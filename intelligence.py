import csv, hashlib, io, json, logging, math, threading, time
from datetime import datetime, timezone, timedelta
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import requests
from shapely.geometry import Point, shape
from shapely.prepared import prep
from flask import request, jsonify, abort, g, Response
from recovery import compare, dates
from werkzeug.exceptions import HTTPException

boundary=json.loads(Path(__file__).with_name("india.geojson").read_text())
state=shape(boundary["geometry"])
prepared_state=prep(state)
zones={
    "Dehradun":(30.32,78.03),"Nainital":(29.38,79.46),"Shimla":(31.10,77.17),"Srinagar":(34.08,74.79),
    "Jaipur":(26.91,75.79),"Udaipur":(24.58,73.71),"Ahmedabad":(23.02,72.57),"Bhopal":(23.26,77.41),
    "Jabalpur":(23.18,79.99),"Raipur":(21.25,81.63),"Jagdalpur":(19.08,82.02),"Nagpur":(21.15,79.09),
    "Gadchiroli":(20.18,80.00),"Nashik":(19.99,73.79),"Ranchi":(23.34,85.31),"Bhubaneswar":(20.30,85.82),
    "Sambalpur":(21.47,83.97),"Guwahati":(26.14,91.74),"Shillong":(25.58,91.89),"Imphal":(24.82,93.94),
    "Aizawl":(23.73,92.72),"Hyderabad":(17.39,78.49),"Visakhapatnam":(17.69,83.22),"Bengaluru":(12.97,77.59),
    "Wayanad":(11.69,76.13),"Ooty":(11.41,76.70),
}
feeds={"J1":"viirs-noaa20-viirs-c2","J2":"viirs-noaa21-viirs-c2","SUOMI":"viirs-snpp-c2"}
lock=threading.Lock()
ist=timezone(timedelta(hours=5,minutes=30))
def setup(db):
    db.executescript("""
    create table if not exists thermal(id text primary key, observed real,lat real,lng real,platform text,
    confidence text,frp real,daynight text,received real,version text);
    create index if not exists thermal_time on thermal(observed);
    create table if not exists intelligence_cache(name text primary key,stamp real,payload text,error text);
    create table if not exists reviews(source text,forest text,actor text,stamp real,note text,primary key(source,forest));
    create table if not exists recovery(id text primary key,forest text,stamp real,actor text,result text);
    create table if not exists briefings(week text primary key,content blob);
    """)

def fetch_hotspots(code):
    url=f"https://firms.modaps.eosdis.nasa.gov/data/active_fire/{feeds[code]}/South_Asia/{code}_VIIRS_C2_South_Asia_7d.csv"
    res=requests.get(url,timeout=30)
    res.raise_for_status()
    rows=csv.DictReader(io.StringIO(res.content.decode('utf-8-sig')))
    if not {'acq_date','latitude','longitude','satellite','acq_time'}<=set(rows.fieldnames or []):
        raise ValueError('FIRMS format')
    output=[]
    for row in rows:
        lat,lng=float(row["latitude"]),float(row["longitude"])
        if not (67.5<=lng<=97.6 and 6.4<=lat<=37.5 and prepared_state.covers(Point(lng,lat))): continue
        stamp=datetime.strptime(row["acq_date"]+row["acq_time"].zfill(4),"%Y-%m-%d%H%M").replace(tzinfo=timezone.utc).timestamp()
        platform=row['satellite']
        key=hashlib.sha256(f"{platform}|{stamp}|{lat}|{lng}".encode()).hexdigest()
        output.append((key,stamp,lat,lng,platform,row['confidence'],float(row['frp']) if row.get('frp') else None,row.get('daynight'),time.time(),row.get('version')))
    return output

def weather():
    params=dict(latitude=','.join(str(p[0]) for p in zones.values()),longitude=','.join(str(p[1]) for p in zones.values()),
        current="temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,precipitation",
        daily="temperature_2m_max,relative_humidity_2m_min,wind_speed_10m_max,precipitation_sum",
        timezone="Asia/Kolkata",forecast_days=7,past_days=30)
    res=requests.get("https://api.open-meteo.com/v1/forecast",params=params,timeout=25)
    res.raise_for_status()
    result=[]
    for (name,(lat,lng)),data in zip(zones.items(),res.json(),strict=True):
        d=data['daily']
        days=[]
        for i in range(30,37):
            day={k:v[i] for k,v in d.items()}
            ranks=[]
            for k,sign in [('temperature_2m_max',1),('relative_humidity_2m_min',-1),('wind_speed_10m_max',1),('precipitation_sum',-1)]:
                vals=d[k]
                if None in vals[:30] or vals[i] is None:break
                ranks.append(sum(1 if sign*(vals[i]-v)>0 else .5 if v==vals[i] else 0 for v in vals[:30])/30)
            score=round(sum(ranks)*25) if len(ranks)==4 else None
            day.update(score=score,level=['Low','Moderate','High','Very high'][min(3,score//25)] if score is not None else 'Unknown')
            days.append(day)
        result.append(dict(name=name,lat=lat,lng=lng,current=data['current'],days=days))
    return result

def refresh(connection):
    if not lock.acquire(False):return
    try:
        def run(name):
            with connection() as db:
                last=db.execute('select stamp,error from intelligence_cache where name=?',(name,)).fetchone()
            if last and not last['error'] and time.time()-last['stamp']<(3600 if name=='weather' else 1800):return
            try:
                data=weather() if name=='weather' else fetch_hotspots(name)
                with connection(True) as db:
                    if name!='weather':
                        db.executemany("insert into thermal values(?,?,?,?,?,?,?,?,?,?) on conflict(id) do update set confidence=excluded.confidence,frp=excluded.frp,version=excluded.version",data)
                    db.execute("insert into intelligence_cache values(?,?,?,NULL) on conflict(name) do update set stamp=excluded.stamp,payload=excluded.payload,error=NULL",(name,time.time(),json.dumps(data if name=='weather' else len(data))))
            except Exception:
                logging.exception("Feed unavailable: %s",name)
                with connection(True) as db:
                    db.execute("insert into intelligence_cache values(?,0,'null','Unavailable') on conflict(name) do update set error='Unavailable'",(name,))
        with ThreadPoolExecutor(4) as pool:list(pool.map(run,[*feeds,'weather']))
    finally:lock.release()

def summary(db,start,end):
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.lib.pagesizes import A4
    buf=io.BytesIO()
    pdf=Canvas(buf,pagesize=A4)
    y=800
    def line(value,size=11):
        nonlocal y
        if y<52:pdf.showPage();y=800
        pdf.setFont("Helvetica",size)
        pdf.drawString(36,y,str(value)[:100]);y-=size+9
    def stamp(t):return datetime.fromtimestamp(t,ist).strftime('%d %b %Y %H:%M')
    line("VanRaksha   /   All-India weekly briefing",20)
    line(f"{stamp(start)} to {stamp(end)} IST (end exclusive)")
    def count(table,col,a,b):
        return db.execute(f"select count(*) as total from {table} where {col}>=? and {col}<?",(a,b)).fetchone()["total"]
    line("Satellite observations",15)
    total=count('thermal','observed',start,end)
    prior=count('thermal','observed',start-604800,start)
    line(f"{total} VIIRS thermal observations. Prior period: {prior}. Counts depend on available passes.")
    line("NASA FIRMS / LANCE. Hotspots need officer review. Local history may be incomplete.")
    for r in db.execute("select * from thermal where observed>=? and observed<? order by observed desc",(start,end)):
        line(f"{stamp(r['observed'])}   {r['platform']}   {r['lat']}, {r['lng']}   {r['confidence']}   FRP {r['frp']} MW")
    line("Community reports and officer decisions",15)
    line(f"Submissions received: {count('reports','created',start,end)}")
    for r in db.execute("select status,count(distinct case_id) as n from history where stamp>=? and stamp<? group by status",(start,end)):
        line(f"{r['status']}   {r['n']} cases with this event")
    line("Weather outlook at generation time",15)
    row=db.execute("select * from intelligence_cache where name='weather'").fetchone()
    if row and row['stamp']:
        line("Open-Meteo, updated "+stamp(row['stamp'])+" IST. Experimental relative index.")
        for z in json.loads(row['payload']):
            day=z['days'][0]
            line(f"{z['name']}   {day['time']}   {day['level']}   max {day['temperature_2m_max']} C   rain {day['precipitation_sum']} mm")
        line("Review elevated zones against field conditions before planning patrols.")
    else:line("Weather unavailable")
    line("Recovery assessments generated this period",15)
    for row in db.execute("select * from recovery where stamp>=? and stamp<?",(start,end)):
        a=json.loads(row['result'])
        line(f"{row['forest'][:8]}   {a['before']} to {a['after']}   dNBR {a['dnbr']}   NDVI change {a['change']}")
    line("Validate vegetation changes on site. Missing imagery cannot establish recovery.")
    pdf.save()
    return buf.getvalue()

def weekly(connection):
    now=datetime.now(ist)
    cutoff=(now-timedelta(days=now.weekday())).replace(hour=0,minute=0,second=0,microsecond=0)
    with connection(True) as db:
        key=cutoff.date().isoformat()
        if not db.execute('select 1 from briefings where week=?',(key,)).fetchone():
            db.execute('insert into briefings values(?,?)',(key,summary(db,cutoff.timestamp()-604800,cutoff.timestamp())))

def start(connection):
    def loop():
        while True:
            try:
                refresh(connection)
                weekly(connection)
            except Exception:logging.exception('Scheduled refresh failed')
            time.sleep(1800)
    threading.Thread(target=loop,daemon=True).start()

def register(app,connection,officer):
    @app.get('/api/imagery')
    @officer
    def imagery():
        lat,lng=request.args.get('lat',type=float),request.args.get('lng',type=float)
        if lat is None or lng is None or not prepared_state.covers(Point(lng,lat)):
            abort(400,'Choose a site within India.')
        try:return jsonify(dates=dates(lat,lng))
        except requests.RequestException:abort(503,'Image catalogue unavailable. Retry later.')

    @app.get('/api/intelligence')
    @officer
    def intelligence():
        with connection() as db:
            cache={r['name']:dict(stamp=r['stamp'],error=r['error'],value=json.loads(r['payload'])) for r in db.execute("select * from intelligence_cache")}
            def rows(query):return [dict(r) for r in db.execute(query)]
            return jsonify(boundary=boundary,cache=cache,hotspots=rows("select * from thermal order by observed desc limit 8000"),
                links=rows("select * from reviews"),weeks=rows("select week from briefings order by week desc"),
                recovery=[dict(forest=r['forest'],**json.loads(r['result'])) for r in db.execute("select * from recovery order by stamp desc")])
    @app.get('/api/brief/<week>')
    @officer
    def brief(week):
        with connection() as db:
            if week=='current':
                end=time.time()
                data=summary(db,end-604800,end)
            else:
                row=db.execute("select content from briefings where week=?",(week,)).fetchone()
                if not row:abort(404)
                data=row['content']
        return Response(data,mimetype='application/pdf')

    @app.post('/api/intelligence')
    @officer
    def record():
        data=request.get_json()
        try:
            forest=str(__import__('uuid').UUID(data['forest']))
            if 'source' in data:
                source=data['source']
                with connection(True) as db:
                    if not db.execute('select id from thermal where id=? union select id from reports where id=?',(source,source)).fetchone():abort(404)
                    db.execute("insert into reviews values(?,?,?,?,?) on conflict do nothing",(source,forest,g.actor,time.time(),'Officer linked evidence'))
            else:
                lat,lng=float(data['lat']),float(data['lng'])
                if not prepared_state.covers(Point(lng,lat)):abort(400,'Choose a site within India.')
                result=compare(lat,lng,data['before'],data['after'])
                with connection(True) as db:
                    db.execute("insert into recovery values(?,?,?,?,?) on conflict do nothing",(forest+result['before']+result['after'],forest,time.time(),g.actor,json.dumps(result)))
        except HTTPException:raise
        except (ValueError,KeyError,TypeError,AttributeError) as exc:abort(400,str(exc))
        except Exception:
            logging.exception("Imagery unavailable")
            abort(503,'Satellite imagery unavailable. Try another date or retry later.')
        return jsonify(saved=True)

