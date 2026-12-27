from zipfile import ZipFile
from collections import Counter
from pathlib import Path

base = Path(".boundary-cache/features")
stats = Counter()
with ZipFile(base / "allCountries.zip").open("allCountries.txt") as f, open(
    base / "filtered.tsv", "wb"
) as out:
    for line in f:
        a = line.split(b"\t")
        if (
            a[7] in (b"FLLS", b"PK", b"MT", b"VLC", b"PASS", b"MTS", b"DSRT", b"GAP")
            or a[7]
            in (
                b"PPL",
                b"PPLA",
                b"PPLA2",
                b"PPLA3",
                b"PPLA4",
                b"PPLA5",
                b"PPLC",
                b"PPLG",
            )
            and (a[14] != b"0" or a[7] == b"PPLC")
        ):
            out.write(line)
            stats[a[7]] += 1
print(stats)
