"""Run from project root with Python 3 and Shapely 2. Downloads are build inputs only."""
import gzip, json, math, urllib.request
from collections import defaultdict
from pathlib import Path
from shapely import STRtree, MultiLineString, line_merge, get_parts, get_coordinates, to_geojson
from shapely.geometry import shape
from shapely.ops import polylabel

out = Path("public/admin")
out.mkdir(parents=True, exist_ok=True)
manifest, credits = [], []
def write(key, data):
    (out/(key+'.json.gz')).write_bytes(gzip.compress(json.dumps(data,separators=(',',':')).encode(),mtime=0))

def save(key,kind,records,boxes):
    bounds=[op(b[i] for b in boxes) for i,op in enumerate([min,min,max,max])]
    manifest.append([key,kind,*bounds])
    write(key,records)

def load(key):
    cache=Path('.boundary-cache')
    cache.mkdir(exist_ok=True)
    def download(path,url):
        if not path.exists():
            with urllib.request.urlopen(url,timeout=90) as r:
                path.write_bytes(r.read())
        return json.loads(path.read_bytes())
    meta=download(cache/(key+'.json'),f'https://www.geoboundaries.org/api/current/gbOpen/{key[:3]}/ADM{key[3]}/')
    credits.append(meta)
    features=download(cache/(key+'.geojson'),meta['simplifiedGeometryGeoJSON'])['features']
    assert len(features)==int(meta['admUnitCount'])
    return [(f['properties']['shapeName'],shape(f['geometry']),f['properties']['shapeID']) for f in features]

def cell(p,step):
    return (math.floor(p.x/step),math.floor(p.y/step)) if step else (0,0)

def prepare(key,step,parents,simplify):
    regions=load(key)
    bins=defaultdict(list)
    labels=defaultdict(list)
    edges={}
    shared=[]
    if parents:
        tree=STRtree([g for _,g,_ in parents])
    for name,geom,uid in regions:
        largest=max(get_parts(geom),key=lambda p:p.area)
        anchor=polylabel(largest,tolerance=.002) if largest.is_valid else largest.representative_point()
        idx=cell(anchor,step)
        slim=geom.simplify(simplify) if simplify else geom
        for piece in get_parts(slim):
            bins[cell(piece.representative_point(),step)].append((name,piece,uid))
        labels[idx].append([name,round(anchor.x,5),round(anchor.y,5)])
        if not parents: continue
        # Only internal edges between siblings. Keep parent lines in their own source.
        parent=tree.nearest(anchor)
        for part in get_parts(geom):
            for ring in [part.exterior,*part.interiors]:
                pts=list(ring.coords)
                for a,b in zip(pts,pts[1:]):
                    edge=tuple(sorted((a,b)))
                    if edge not in edges: edges[edge]=parent
                    elif edges[edge]==parent and a!=b: shared.append(edge)
    for idx,items in bins.items():
        suffix=key+'_%s_%s'%idx
        boxes=[g.bounds for _,g,_ in items]
        save(suffix+'p','polygon',[[name,json.loads(to_geojson(g)),uid] for name,g,uid in items],boxes)
    for idx,points in labels.items():
        save(key+'_%s_%sn'%idx,'name',points,[(x,y,x,y) for _,x,y in points])
    if shared:
        lines=defaultdict(list)
        for ln in get_parts(line_merge(MultiLineString(shared))):
            lines[cell(ln.centroid,step)].append(ln)
        for idx,items in lines.items():
            save(key+'_%s_%sl'%idx,'line',[[[round(x,6),round(y,6)] for x,y in ln.coords] for ln in items],[ln.bounds for ln in items])
    print(key,len(regions),len(shared))
    return regions

policy = json.loads(Path("config/administrative-regions.json").read_text())
countries = policy.get("countries", [])
if len({c["iso"] for c in countries}) != len(countries):
    raise ValueError("Duplicate ISO code in administrative-regions.json")
for country in countries:
    settings = country.get("prepare", {})
    local = country.get("replacement", {}).get("levels", [])
    previous = None
    for level, step in enumerate(settings.get("steps", []), 1):
        previous = prepare(country["iso"] + str(level), step,
                           previous if level in local else None,
                           settings.get("simplify", 0))
(out/'index.json').write_text(json.dumps(manifest,separators=(',',':')))
(out/'sources.json').write_text(json.dumps(credits,indent=2))
