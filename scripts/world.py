"""Prepare small, same-level topology shards. Run scripts/fetch-world.mjs first."""
import json, subprocess, urllib.request
from collections import defaultdict
from pathlib import Path
import shapely as sh
from shapely.geometry import shape
cache=Path('.boundary-cache')
out=Path('public/admin/world')
out.mkdir(exist_ok=True)
def natural(filename,layer):
    p=cache/(filename+'.geojson')
    if not p.exists():
        urllib.request.urlretrieve('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_'+layer+'.geojson',p)
    return json.loads(p.read_bytes())['features']

def bounds(g):
    return [round(v,6) for v in g.bounds]

countries=[]
for f in natural('world','admin_0_countries'):
    p=f['properties']
    iso=p['ADM0_A3']
    if not Path('public/admin/countries',iso+'.json.gz').exists():continue
    # Group small islands into a coarse grid instead of one ocean-spanning box.
    cells=defaultdict(list)
    for g in sh.get_parts(shape(f['geometry'])):
        cells[(int(g.bounds[0]//5),int(g.bounds[1]//5))].append(g)
    countries.append([iso,p['ISO_A2'],p['ISO_A3'],[bounds(sh.geometry.GeometryCollection(gs)) for gs in cells.values()]])

english=defaultdict(list)
for f in natural('states','admin_1_states_provinces'):
    p=f['properties']
    if p['name_en'] and f['geometry']:
        english[p['adm0_a3']].append((p['name_en'],sh.make_valid(shape(f['geometry']).simplify(.003))))

def translated(g,iso,name):
    # Match only a single high-overlap shape at the same administrative level.
    candidate=sh.make_valid(g.simplify(.003))
    if not candidate.area:return name
    for label,other in english[iso]:
        if not .86<other.area/candidate.area<1/.86:continue
        if not sh.intersects(candidate,other):continue
        if sh.intersection(candidate,other).area>.86*max(candidate.area,other.area):
            return label
    return name

pack=subprocess.Popen(['node','scripts/pack.mjs'],stdin=subprocess.PIPE,text=True)
def shard(key,items,depth=0):
    if not items:return
    w,s,e,n=sh.total_bounds([g for g,_,_ in items])
    if sum(sh.get_num_coordinates(g) for g,_,_ in items)>40000 and depth<14:
        mid=(w+e)/2 if e-w>n-s else (s+n)/2
        boxes=[(w,s,mid,n),(mid,s,e,n)] if e-w>n-s else [(w,s,e,mid),(w,mid,e,n)]
        for box in boxes:
            pieces=[]
            for g,name,uid in items:
                for part in sh.get_parts(sh.clip_by_rect(g,*box)):
                    if part.geom_type=='Polygon' and part.area:pieces.append((part,name,uid))
            shard(key,pieces,depth+1)
        return
    data=[]
    for g,name,uid in items:
        d=json.loads(sh.to_geojson(g))
        d.update(id=uid,properties={'name':name})
        data.append(d)
    code=key+'_'+str(len(tiles[key]))
    print(json.dumps([code,data],separators=(',',':')),file=pack.stdin)
    tiles[key].append([round(v,6) for v in (w,s,e,n)])

existing={d['boundaryID'] for d in json.loads(Path('public/admin/sources.json').read_bytes())}
tiles=defaultdict(list)
meta=[]
for d in sorted(json.loads((cache/'all.json').read_bytes()),key=lambda d:d['boundaryID']):
    iso=d['boundaryISO']
    level=int(d['boundaryType'][-1])
    key=iso+str(level)
    if not level or d['boundaryID'] in existing:continue
    path=cache/(key+'.geojson')
    status='available'
    if d['boundaryLicense'].startswith('Other'):status='license review'
    elif int(d['admUnitCount'])>20000:status='size limit'
    elif not path.exists():status='download missing'
    if status=='available':
        rows=json.loads(path.read_bytes())['features']
        if len(rows)!=int(d['admUnitCount']):status='partial simplified layer'
        items=[]
        for i,f in enumerate(rows):
            p=f['properties']
            if not f['geometry']:continue
            g=shape(f['geometry'])
            name=p.get('shapeName') or ''
            if level==1:name=translated(g,iso,name)
            uid=key+':'+str(p.get('shapeID') or i)
            for part in sh.get_parts(g):
                if part.geom_type=='Polygon' and part.area:items.append((part,name,uid))
        shard(key,items)
    meta.append({k:d[k] for k in ('boundaryID','boundaryYear','boundaryCanonical','boundaryLicense','boundarySource','boundarySourceURL','licenseSource','simplifiedGeometryGeoJSON','admUnitCount')}|{'status':status,'features':len(rows) if tiles.get(key) else 0})
    if len(meta)%40==0:print(len(meta),key,flush=True)
pack.stdin.close()
assert pack.wait()==0
(out/'index.json').write_text(json.dumps({'countries':countries,'tiles':tiles},separators=(',',':')))
(out/'sources.json').write_text(json.dumps(meta,indent=1))
