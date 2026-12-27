"""Generate polygon masks only for checking paired ISO codes on international lines."""
import gzip
import json
import urllib.request
from pathlib import Path
from shapely import get_parts, to_geojson
from shapely.geometry import shape

src = Path('.boundary-cache/world.geojson')
src.parent.mkdir(exist_ok=True)
if not src.exists():
    urllib.request.urlretrieve('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_0_countries.geojson', src)
out = Path('public/admin/countries')
out.mkdir(exist_ok=True)
codes = []
for f in json.loads(src.read_bytes())['features']:
    p = f['properties']
    code = p['ADM0_A3']
    if len(code) != 3 or not code.isalpha():
        continue
    parts = [[p['NAME_EN'], json.loads(to_geojson(g)), code]
             for g in get_parts(shape(f['geometry']).simplify(.0005))]
    assert code not in codes
    codes.append(code)
    (out/(code+'.json.gz')).write_bytes(gzip.compress(json.dumps(parts,separators=(',',':')).encode(),mtime=0))
(out/'index.json').write_text(json.dumps(sorted(codes)))
