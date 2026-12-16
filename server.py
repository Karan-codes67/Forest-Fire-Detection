from pathlib import Path
import os, sqlite3, json, time, uuid, math, re, logging
from datetime import datetime
from contextlib import contextmanager
from difflib import SequenceMatcher
from functools import wraps
from flask import Flask, request, jsonify, abort, g, Response
from werkzeug.exceptions import HTTPException
import requests
import intelligence
import reporter_auth
from report_db import open_postgres
from detection import analyze, decode, fingerprint

root = Path(__file__).resolve().parent
app = Flask(__name__, static_folder=str(root/"dist"), static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 9*1024*1024
env_file = root / ".env.local"
settings = (
    dict(line.split("=", 1) for line in env_file.read_text(encoding="utf-8").splitlines()
         if "=" in line and not line.startswith("#"))
    if env_file.is_file() else {}
)
settings.update(os.environ)
private = Path(os.environ.get("VANRAKSHA_DATA_DIR", root / ".private"))
private.mkdir(parents=True, exist_ok=True)
database = private/"reports.db"
statuses = ["NEW REPORT","UNDER VERIFICATION","FIELD VERIFIED","CONFIRMED FIRE","SMOKE ONLY",
            "NO FIRE DETECTED","LOCATION NOT FOUND","UNABLE TO VERIFY","RESOLVED"]


@contextmanager
def connection(write=False, initialize=False):
    if database_url := settings.get("DATABASE_URL"):
        with open_postgres(database_url, write, initialize) as db:
            yield db
        return
    db = sqlite3.connect(database, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        db.execute("pragma foreign_keys=on")
        db.execute("begin immediate" if write else "begin")
        with db:
            yield db
    finally:
        db.close()


def setup():
    with connection(initialize=True) as db:
        db.executescript("""
        create table if not exists cases(id text primary key,status text not null,priority text not null,
         version integer default 1, merged text references cases(id));
        create table if not exists reports(id text primary key,case_id text references cases(id) not null,
         phone text not null check(length(phone)=10), created real not null, info text not null check(json_valid(info)),
         fingerprint text, photo blob,mime text);
        create index if not exists case_reports on reports(case_id);
        create table if not exists history(case_id text references cases(id),actor text,stamp real,status text,note text);
        create table if not exists limits(client text,stamp real);
        """)
        db.executescript("""
        create table if not exists deployment(case_id text primary key references cases(id),
            team text, personnel integer, vehicles integer, equipment text);
        create table if not exists delivery_seen(actor text, report_id text references reports(id),
            primary key(actor,report_id));
        """)
        intelligence.setup(db)


@app.get("/")
def home():
    return app.send_static_file("index.html")


@app.get("/healthz")
def health():
    return jsonify(ok=True)


@app.get("/civilian/")
@app.get("/officer/")
def installed_app():
    role = request.path.strip("/")
    html = (root / "dist" / "index.html").read_text(encoding="utf-8")
    manifest = f'<link rel="manifest" href="/apps/{role}.webmanifest">'
    return html.replace("</head>", f"{manifest}</head>")


@app.after_request
def headers(response):
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"]="private, no-store"
        response.headers["X-Content-Type-Options"]="nosniff"
    return response


@app.errorhandler(HTTPException)
def error(e):
    return jsonify(error="Photo too large. Choose up to 8 MB or remove it." if e.code==413 else e.description),e.code


def officer(fn):
    @wraps(fn)
    def check(*args,**kwargs):
        auth = request.headers.get("Authorization","")
        if not auth.startswith("Bearer "):
            abort(401,"Sign in to review incidents.")
        try:
            res = requests.get(settings["VITE_SUPABASE_URL"]+"/auth/v1/user",
                  headers={"apikey":settings["VITE_SUPABASE_PUBLISHABLE_KEY"],"Authorization":auth},timeout=8)
        except requests.RequestException:
            abort(503,"Officer verification temporarily unavailable.")
        if not res.ok or res.json()["id"] not in settings.get("OFFICER_IDS","").split(","):
            abort(403,"This session needs an approved officer account.")
        g.actor=res.json()["id"]
        return fn(*args,**kwargs)
    return check


def throttle(phone):
    now=time.time()
    with connection(True) as db:
        db.execute("delete from limits where stamp<?",(now-600,))
        for client,limit in [(request.remote_addr,40),("phone:"+phone,8)]:
            if db.execute("select count(*) as total from limits where client=?",(client,)).fetchone()["total"]>=limit:
                abort(429,"Too many submissions. Try again in 10 minutes.")
            db.execute("insert into limits values(?,?)",(client,now))


def similar(a,b):
    return bool(a and b and (int(a,16)^int(b,16)).bit_count()<=10)


def reports(db,key):
    rows=db.execute("select id,phone,created,info,fingerprint from reports where case_id=? order by created",(key,))
    return [dict(json.loads(row["info"]),id=row["id"],phone=row["phone"],created=row["created"],
                 fingerprint=row["fingerprint"]) for row in rows]


def summarize(items,status):
    phones,images=set(),[]
    count=0
    for item in items:
        hashcode=item["fingerprint"]
        item["repeat"]=item["phone"] in phones or any(similar(hashcode,h) for h in images)
        if not item["repeat"]:
            count+=1
        phones.add(item["phone"])
        if hashcode:
            images.append(hashcode)
    located=any(x["lat"] is not None or x["landmark"] for x in items)
    likely=any(x["ai"]["status"]=="LIKELY MATCH" and not x["repeat"] for x in items)
    if status=="CONFIRMED FIRE" or (located and (count>=3 or count>=2 and likely)):
        priority="HIGH"
    elif status in ["FIELD VERIFIED","SMOKE ONLY"] or likely or count>=2 or located:
        priority="MEDIUM"
    else:
        priority="LOW"
    return count,priority


def related(a,b):
    if abs(a["observed"]-b["observed"])>7200:
        return False
    if a["lat"] is None or b["lat"] is None:
        return False
    distance=111200*math.hypot(a["lat"]-b["lat"],(a["lng"]-b["lng"])*math.cos(math.radians(a["lat"])))
    compatible=a["kind"]==b["kind"] or "Both" in [a["kind"],b["kind"]] or "Unsure" in [a["kind"],b["kind"]]
    text=bool(a["note"] and SequenceMatcher(None,a["note"].lower(),b["note"].lower()).ratio()>.7)
    return distance<1000 and (compatible or text or similar(a["fingerprint"],b["fingerprint"]))


reporter = reporter_auth.register(app,settings,private,connection)

@app.get("/api/deliveries")
@officer
def deliveries():
    with connection() as db:
        offline = "info::jsonb ->> 'offline' = 'true'" if settings.get("DATABASE_URL") else "json_extract(info,'$.offline')=1"
        rows = db.execute(f"""select id,case_id,created,info
        from reports where {offline}
        and not exists(select 1 from delivery_seen where actor=? and report_id=reports.id)
        order by created desc""", (g.actor,))
        items = []
        for row in rows:
            report = dict(row)
            info = json.loads(report.pop("info"))
            report.update(kind=info.get("kind"), lat=info.get("lat"), lng=info.get("lng"))
            items.append(report)
        return jsonify(items=items)

@app.post("/api/deliveries/<key>")
@officer
def seen(key):
    with connection(True) as db:
        db.execute("insert into delivery_seen select ?,id from reports where id=? on conflict do nothing",(g.actor,key))
    return jsonify(saved=True)

@app.post("/api/reports")
def intake():
    verified=reporter()
    if not verified:
        abort(401,"Please sign in by phone again.")
    form=request.form
    if verified!=form.get("phone"):
        abort(403,"Sign in with the original phone number.")
    phone=form.get("phone","").strip()
    if not re.fullmatch("[0-9]{10}",phone):
        abort(400,"Enter a 10-digit mobile number.")
    if form.get("kind") not in ("Fire","Smoke","Both","Unsure"):
        abort(400,"Choose what you saw.")
    try:
        key=str(uuid.UUID(form["id"]))
        saved=datetime.fromisoformat(form["savedAt"]).timestamp() if form.get("savedAt") else None
        observed=datetime.fromisoformat(form["observed"]).timestamp()
        if observed>time.time()+60 or observed<0:
            raise ValueError()
        lat=lng=None
        if form.get("location") in ("Exact","Approximate"):
            lat,lng=float(form["lat"]),float(form["lng"])
            if not (-90<=lat<=90 and -180<=lng<=180) or form.get("confirmed")!="yes":
                raise ValueError()
        elif form.get("location")!="Unknown":
            raise ValueError()
    except (ValueError,OverflowError,OSError):
        abort(400,"Check the observation time and confirm the map pin or choose unknown location.")
    info={k:form.get(k,"").strip() for k in ["area","landmark","note","kind","location"]}
    if any(len(v)>600 for v in info.values()):
        abort(400,"Please shorten your description.")
    with connection() as db:
        if db.execute("select 1 from reports where id=?",(key,)).fetchone():
            return jsonify(id=key)
    throttle(phone)
    raw=mime=hashcode=None
    ai={"status":"NOT AVAILABLE","boxes":[]}
    upload=request.files.get("photo")
    if upload and upload.filename:
        raw=upload.read()
        if len(raw)>8*1024*1024:
            abort(413)
        try:
            image,mime=decode(raw)
        except ValueError as exc:
            abort(400,str(exc))
        if mime!=upload.mimetype:
            abort(400,"File type mismatch. Replace or remove the photo.")
        hashcode=fingerprint(image)
        try:
            if os.environ.get("VANRAKSHA_DISABLE_AI") == "1":
                ai = {"status": "ANALYSIS UNAVAILABLE", "boxes": [],
                      "reason": "Photo saved for manual review."}
            else:
                ai = analyze(image)
        except Exception:
            logging.exception("Inference failed")
            ai={"status":"ANALYSIS UNAVAILABLE","boxes":[],"reason":"Manual review required."}
    info.update(offline=form.get("offline")=="yes",lat=lat,lng=lng,observed=observed,savedAt=saved,ai=ai,photo=bool(raw))
    now=time.time()
    with connection(True) as db:
        if db.execute("select 1 from reports where id=?",(key,)).fetchone():
            return jsonify(id=key)
        _,priority=summarize([dict(info,phone=phone,fingerprint=hashcode)],statuses[0])
        db.execute("insert into cases(id,status,priority) values(?,?,?)",(key,statuses[0],priority))
        db.execute("insert into reports values(?,?,?,?,?,?,?,?)",(key,key,phone,now,json.dumps(info),hashcode,raw,mime))
        db.execute("insert into history values(?,?,?,?,?)",(key,"Public",now,statuses[0],key))
    return jsonify(id=key,ai=ai)


@app.get("/api/photo/<key>")
@officer
def photo(key):
    with connection() as db:
        row=db.execute("select photo,mime from reports where id=?",(key,)).fetchone()
        if not row or not row["photo"]:
            abort(404)
        return Response(row["photo"],mimetype=row["mime"])


@app.get("/api/cases")
@officer
def inbox():
    with connection() as db:
        cases=[dict(row) for row in db.execute("select * from cases where merged is null order by (select min(created) from reports where case_id=cases.id) desc, id")]
        for case in cases:
            deployment=db.execute("select * from deployment where case_id=?",(case["id"],)).fetchone()
            case["deployment"]=dict(deployment) if deployment else {}
            case["items"]=reports(db,case["id"])
            case["count"],_=summarize(case["items"],case["status"])
            case["history"]=[dict(h) for h in db.execute("select * from history where case_id=? order by stamp",(case["id"],))]
        for c in cases:
            c["matches"]=[d["id"] for d in cases if d!=c and d["status"]!="RESOLVED"
                and any(related(x,y) for x in c["items"] for y in d["items"])]
    return jsonify(cases=cases,statuses=statuses)


@app.post("/api/cases/<key>")
@officer
def update(key):
    change=request.get_json()
    note=change.get("note","")
    if not isinstance(note,str) or len(note)>600:
        abort(400,"Use a shorter note.")
    with connection(True) as db:
        case=db.execute("select * from cases where id=? and merged is null",(key,)).fetchone()
        if not case or case["version"]!=change.get("version") or case["status"]=="RESOLVED":
            abort(409,"Incident changed. Refresh to review the latest record.")
        status=change.get("status")
        other=change.get("merge")
        if other:
            target=db.execute("select * from cases where id=? and merged is null",(other,)).fetchone()
            if not target or other==key or target["status"] not in ("NEW REPORT",case["status"]) or target["version"]!=change.get("otherVersion") or not any(
                    related(x,y) for x in reports(db,key) for y in reports(db,other)):
                abort(409,"Link a matching new report or an active case with the same status. Refresh the inbox.")
            db.execute("update cases set merged=? where id=?",(key,other))
            for table in ("reports","history"):
                db.execute(f"update {table} set case_id=? where case_id=?",(key,other))
            status=case["status"]
            note="Linked "+other
        elif status not in statuses[1:] or (status=="RESOLVED" and change.get("confirm") is not True):
            abort(400,"Confirm the status change.")
        if status=="RESOLVED":
            team=change.get("team","")
            equipment=change.get("equipment","")
            counts=[change.get(k) for k in ("personnel","vehicles")]
            if any(not isinstance(v,str) or len(v)>200 for v in (team,equipment)) or any(
                n is not None and (type(n) is not int or not 0<=n<=100000) for n in counts):
                abort(400,"Check team and resource quantities.")
            db.execute("insert into deployment values(?,?,?,?,?)",(key,team.strip(),*counts,equipment.strip()))
        _,priority=summarize(reports(db,key),status)
        db.execute("update cases set status=?,priority=?,version=version+1 where id=?",(status,priority,key))
        db.execute("insert into history values(?,?,?,?,?)",(key,g.actor,time.time(),status,note))
    return jsonify(saved=True)


intelligence.register(app,connection,officer)
def serve_local(serve):
    addresses = ["127.0.0.1"]
    host = os.environ.get("VANRAKSHA_HOST")
    if host and host not in addresses:
        addresses.append(host)
    listeners = [f"{address}:4173" for address in addresses]
    for listener in listeners:
        print(f"VanRaksha available at http://{listener}/", flush=True)
    serve(app, listen=" ".join(listeners), threads=6, max_request_body_size=10*1024*1024)


if __name__=="__main__":
    from waitress import serve
    setup()
    intelligence.start(connection)
    port = os.environ.get("PORT")
    if port:
        options = {}
        if os.environ.get("RENDER") == "true":
            options.update(
                trusted_proxy="*",
                trusted_proxy_count=1,
                trusted_proxy_headers={"x-forwarded-for", "x-forwarded-proto"},
            )
        serve(app, host="0.0.0.0", port=int(port), threads=6,
              max_request_body_size=10*1024*1024, **options)
    else:
        serve_local(serve)
