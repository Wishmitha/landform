"""Download fixed numeric sources and the current official SCUFN catalogue."""

import gzip
import json
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

root = Path(sys.argv[1] if len(sys.argv) > 1 else ".bathymetry-cache")
root.mkdir(parents=True, exist_ok=True)
here = Path(__file__).parent
lakes = json.loads((here / "lakes.json").read_text())


def fetch(name, url, *extra):
    dst = root / name
    if not dst.exists():
        part = root / (name + ".part")
        cmd = ["curl", "-fsSL", "--retry", "2", url, *extra]
        if name == "grid.zip":
            # Avoid timeouts on the multi-GB CEDA transfer.
            with part.open("ab") as f:
                while f.tell() < 4_252_016_343:
                    start = f.tell()
                    end = min(start + 99_999_999, 4_252_016_342)
                    buf = subprocess.check_output(
                        cmd
                        + [
                            "--range",
                            f"{start}-{end}",
                            "--max-filesize",
                            str(end - start + 1),
                        ]
                    )
                    if len(buf) != end - start + 1:
                        raise ValueError("Incomplete GEBCO range")
                    f.write(buf)
        else:
            subprocess.run(cmd + ["-o", str(part)], check=True)
        part.replace(dst)
    return dst


for layer in range(3):
    fetch(
        f"{layer}.json",
        "https://services2.arcgis.com/C8EMgrsFcRFL6LrL/arcgis/rest/services/"
        f"Undersea_Features/FeatureServer/{layer}/query",
        "-G",
        "--data-urlencode",
        "where=UPPER(TYPE) IN ('TRENCH','DEEP')",
        "-d",
        "outFields=*&outSR=4326&f=geojson",
    )
for lake in lakes:
    key = lake.get("grid")
    if not key or (root / f"{key}.grd").exists():
        continue
    archive = fetch(
        key + ".gz",
        f"https://www.ngdc.noaa.gov/mgg/greatlakes/{key}/data/netcdf/{key}_lld.grd.gz",
    )
    tmp = root / f"{key}.grd.part"
    with gzip.open(archive) as src, tmp.open("wb") as dst:
        shutil.copyfileobj(src, dst)
    tmp.replace(root / f"{key}.grd")
for key, path, member in [
    ("tid", "type_identifier_grid/netcdf/gebco_2026_tid", "GEBCO_2026_TID.nc"),
    ("grid", "ice_surface_elevation/netcdf/GEBCO_2026", "GEBCO_2026.nc"),
]:
    if not (root / member).exists():
        archive = fetch(
            key + ".zip",
            f"https://dap.ceda.ac.uk/bodc/gebco/global/gebco_2026/{path}.zip?download=1",
        )
        with zipfile.ZipFile(archive) as z:
            part = root / (member + ".part")
            with z.open(member) as src, part.open("wb") as dst:
                shutil.copyfileobj(src, dst)
            part.replace(root / member)
subprocess.run(
    [
        sys.executable,
        str(here / "globathy.py"),
        str(root),
        *[str(l["hydro"]) for l in lakes if "grid" not in l],
    ],
    check=True,
)
