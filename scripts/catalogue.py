"""Attach metadata for interpretation and produce a browsable licensing catalogue."""
from pathlib import Path
from html import escape
import json
out=Path('public/admin/world')
index=json.loads((out/'index.json').read_bytes())
data=json.loads((out/'sources.json').read_bytes())
layers={}
rows=[]
def link(url,text):
    url=url.strip()
    if not url.startswith(('https://','http://')):
        return escape(text)
    return f'<a href="{escape(url)}">{escape(text)}</a>'
for d in data:
    iso,adm,_=d['boundaryID'].split('-')
    key=iso+adm[-1]
    layers[key]=[d['boundaryCanonical'],d['status'],d['features']]
    downloads=' '.join(f'<a href="{key}_{i}.json.gz">{i+1}</a>' for i in range(len(index['tiles'].get(key,[]))))
    rows.append('<tr>'+''.join(f'<td>{v}</td>' for v in [
        link(d['simplifiedGeometryGeoJSON'],iso+' '+adm),escape(d['boundaryCanonical']),escape(d['boundaryYear']),
        link(d['boundarySourceURL'],d['boundarySource']),link(d['licenseSource'],d['boundaryLicense']),
        escape(d['status']),downloads])+'</tr>')
index['metadata']=layers
(out/'index.json').write_text(json.dumps(index,separators=(',',':')))
(out/'index.html').write_text('''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Landform · Worldwide sources</title>
<style>body{font:14px/1.5 system-ui;color:#193d37;background:#faf9f3;margin:3%}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}a{color:#065d76}p{max-width:75ch}</style>
<h1>Worldwide boundary labels</h1>
<p>Derived from <a href="https://www.geoboundaries.org/">geoBoundaries gbOpen</a>, William &amp; Mary geoLab and the contributors below. The reference year applies to each layer. Country codes identify the source datasets. They imply no territorial endorsement.</p>
<p>We split simplified geometry into spatial groups, quantized coordinates, converted them into TopoJSON and matched first-level English names by polygon overlap with public-domain Natural Earth. Each database remains separately available under its listed licence, including <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a> and applicable Creative Commons share-alike terms. Includes © OpenStreetMap contributors where credited. Contains information licensed under the Open Government Licence – Canada.</p>
<p>Follow a layer link for its original polygons or a shard number for the adapted data. A partial simplified layer has a different feature count from the publisher's metadata. See <a href="sources.json">source metadata</a> and <a href="../credits.html">additional regional and national credits</a>.</p>
<table><thead><tr><th>Layer</th><th>Type</th><th>Year</th><th>Source</th><th>Licence</th><th>Coverage</th><th>Shards</th></tr></thead><tbody>'''+ '\n'.join(rows)+'</tbody></table></html>')
