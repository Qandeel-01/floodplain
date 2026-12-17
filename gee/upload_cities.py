"""
Uploads the final city table (names, metrics, 1975–2025 series) to an Earth Engine table asset,
which the Earth Engine App (gee/app.js) reads. Run after analysis/build.py.

    python gee/upload_cities.py
"""
import json
import sys
from pathlib import Path

import ee

ROOT = Path(__file__).resolve().parent.parent
PROJECT = "ee-qandeelf2003"
ASSET = f"projects/{PROJECT}/assets/floodplain_cities"
KEEP = ["city_id", "name", "country", "world_region", "region", "pop2020", "growth_ratio",
        "built1990_km2", "built2020_km2", "built1990_in_flood_km2", "new_built_km2", "new_built_in_flood_km2",
        "share_new_in_flood", "share_1990_in_flood", "share_land_in_flood",
        "exposure_ratio", "selection_ratio", "rank", "rank_all"]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ee.Initialize(project=PROJECT)
    t = (ROOT / "dashboard" / "data" / "data.js").read_text(encoding="utf-8")
    d = json.loads(t[t.index("{"):t.rindex("}") + 1])
    if d["meta"]["sample"]:
        sys.exit("dashboard data is SAMPLE data; run analysis/build.py on real outputs first")
    epochs = d["timeseries"]["epochs"]
    feats = []
    for c in d["cities"]:
        props = {k: c.get(k) for k in KEEP if c.get(k) is not None}
        props["fast"] = 1 if c.get("fast") else 0
        for i, y in enumerate(epochs):
            props[f"built{y}"] = c["ts"]["built"][i]
            props[f"flood{y}"] = c["ts"]["flood"][i]
        feats.append(ee.Feature(ee.Geometry.Point([c["lon"], c["lat"]]), props))
    fc = ee.FeatureCollection(feats)
    try:
        ee.data.deleteAsset(ASSET)
        print("replaced existing", ASSET)
    except Exception:
        pass
    task = ee.batch.Export.table.toAsset(collection=fc, description="floodplain_cities_asset", assetId=ASSET)
    task.start()
    print("started", task.id, "->", ASSET, f"({len(feats)} cities)")


if __name__ == "__main__":
    main()
