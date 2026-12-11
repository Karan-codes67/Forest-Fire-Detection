"""Sentinel-2 L2A comparison on one aligned 1 km square, using public Earth Search COGs."""
from datetime import date
import base64,io
import requests
import numpy as np
from PIL import Image
from pyproj import Transformer
import rasterio
from rasterio.windows import Window
from rasterio.enums import Resampling

def scene(lat,lng,day,tile=None):
    params=dict(collections="sentinel-2-l2a",bbox=f"{lng-.001},{lat-.001},{lng+.001},{lat+.001}",
                datetime=f"{day}T00:00:00Z/{day}T23:59:59Z",limit=20)
    res=requests.get("https://earth-search.aws.element84.com/v1/search",params=params,timeout=18)
    res.raise_for_status()
    items=res.json()['features']
    for item in sorted(items,key=lambda f:f['properties'].get('eo:cloud_cover',100)):
        if tile and item['id'].split('_')[1]!=tile:continue
        return item
    raise ValueError("No matching Sentinel-2 scene on "+day+". Use the available dates for this site.")

def dates(lat,lng):
    params=dict(collections="sentinel-2-l2a",bbox=f"{lng-.001},{lat-.001},{lng+.001},{lat+.001}",limit=100)
    res=requests.get("https://earth-search.aws.element84.com/v1/search",params=params,timeout=15)
    res.raise_for_status()
    return sorted(set(i['properties']['datetime'][:10] for i in res.json()['features']),reverse=True)

def pixels(item,lat,lng):
    bands={}
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_HTTP_TIMEOUT='15',GDAL_HTTP_MAX_RETRY='1'):
        for key in ['scl','nir08','swir22','red']:
            asset=item['assets'][key]
            url=asset['href']
            if not url.startswith('https://sentinel-cogs.s3.us-west-2.amazonaws.com/'):raise ValueError('Unexpected imagery host.')
            with rasterio.open(url) as src:
                x,y=Transformer.from_crs(4326,src.crs,always_xy=True).transform(lng,lat)
                px=round(20/src.res[0])
                row,col=src.index(x,y)
                window=Window(col//px*px-25*px,row//px*px-25*px,50*px,50*px)
                if window.col_off<0 or window.row_off<0 or window.col_off+window.width>src.width or window.row_off+window.height>src.height:
                    raise ValueError('Site is on a tile edge. Choose a nearby site.')
                arr=src.read(1,window=window,out_shape=(50,50),resampling=Resampling.nearest if key=='scl' else Resampling.average).astype(float)
                if key!='scl':
                    band=asset['raster:bands'][0]
                    offset=0 if item['properties'].get('earthsearch:boa_offset_applied') else band.get('offset',0)
                    arr=arr*band['scale']+offset
                bands[key]=arr
    nir=bands['nir08']
    def index(key):
        b=bands[key]
        return np.divide(nir-b,nir+b,out=np.full_like(nir,np.nan),where=(nir>0)&(b>0))
    return np.isin(bands['scl'],[4,5]),index('red'),index('swir22')

def compare(lat,lng,before,after):
    if date.fromisoformat(before)>=date.fromisoformat(after):raise ValueError('Choose two dates in chronological order.')
    pre=scene(lat,lng,before)
    post=scene(lat,lng,after,pre['id'].split('_')[1])
    m,a,b=pixels(pre,lat,lng)
    n,c,d=pixels(post,lat,lng)
    valid=m&n&np.isfinite(a+b+c+d)
    if valid.mean()<.5:raise ValueError('Less than half the site has comparable clear land pixels. Choose clearer dates.')
    def thumbnail(arr):
        rgb=np.zeros((50,50,3),dtype='uint8')
        rgb[:]=[182,189,194]
        v=np.clip(arr[valid],0,1)[:,None]
        rgb[valid]=np.array([187,112,62])*(1-v)+np.array([0,103,51])*v
        out=io.BytesIO()
        Image.fromarray(rgb).resize((200,200),Image.Resampling.NEAREST).save(out,format='PNG')
        return base64.b64encode(out.getvalue()).decode()
    def mean(arr):return round(float(arr[valid].mean()),3)
    return dict(before=before,after=after,lat=lat,lng=lng,coverage=round(valid.mean()*100),pre=mean(a),post=mean(c),
                changes=np.round((b-d)[valid],4).tolist(),
                change=mean(c-a),nbrBefore=mean(b),nbrAfter=mean(d),dnbr=mean(b-d),images=[thumbnail(a),thumbnail(c)],
                scenes=[pre['id'],post['id']])

