#!/bin/sh
set -eu
mkdir -p .boundary-cache/pop
cd .boundary-cache/pop
for file in WUP2025_Cities_Indicators.csv WUP2025-DB-DEGURBA-Cities-Population-Surface-Data.csv.gz; do
  if [ ! -s "$file" ]; then
    curl -fsSL "https://population.un.org/wup/assets/Download/Cities/$file" -o "$file.part"
    mv "$file.part" "$file"
  fi
done
for source in Q143047384 Q112626509 Q137426716 Q42317745; do
  sed "s/SOURCE/$source/" ../../scripts/population.rq > batch.rq
  curl -fsSG https://query.wikidata.org/sparql -A 'Landform/1.0 offline population preparation' --data-urlencode format=json --data-urlencode query@batch.rq -o "$source.part"
  python3 -m json.tool "$source.part" >/dev/null
  mv "$source.part" "$source.json"
  sleep 2
done
