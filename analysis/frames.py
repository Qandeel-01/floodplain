"""
Time-lapse frames for the dashboard: for the top cities, one image per GHSL epoch (1975–2025)
showing the flood zone (blue) and built-up at that epoch, red inside the flood zone and orange
outside, over a grey Sentinel-2 base. Writes dashboard/timelapse/<city_id>_<year>.jpg.

    python analysis/frames.py            top 24 fast-growing cities + Dhaka and Lagos
    python analysis/frames.py --top 40

Needs the Earth Engine Python API (see gee/floodplain.py).
"""

import argparse
import json
import math
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import ee

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "analysis"))
import build  # noqa: E402

OUT = ROOT / "dashboard" / "timelapse"
PROJECT = "ee-qandeelf2003"
GHSL = "JRC/GHSL/P2023A/"
EPOCHS = list(range(1975, 2030, 5))
EXTRA = ["Dhaka", "Lagos"]          # known cases, shown even though they grew less than 2×


def frame_images():
    s2 = (ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED").filterDate("2020-01-01", "2021-01-01")
          .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 20)).select(["B4", "B3", "B2"]).median())
    grey = s2.reduce(ee.Reducer.mean()).visualize(min=0, max=2500, palette=["000000", "ffffff"]).multiply(0.7).uint8()
    # Painted onto a constant image: the raw depth layer is masked outside flood areas, which
    # would make "not flood" (and so the orange built-up outside) disappear.
    depth = ee.ImageCollection("JRC/CEMS_GLOFAS/FloodHazard/v2_1").select("RP100_depth").mosaic()
    flood = ee.Image(0).where(depth.gt(0), 1)
    flood_v = flood.selfMask().visualize(palette=["2b83ba"], opacity=0.45)
    imgs = {}
    for y in EPOCHS:
        b = ee.Image(GHSL + f"GHS_BUILT_S/{y}").select("built_surface").gt(1500)   # ≥15% of the cell built
        out_v = b.And(flood.Not()).selfMask().visualize(palette=["f4a261"], opacity=0.9)
        in_v = b.And(flood).selfMask().visualize(palette=["d7191c"])
        imgs[y] = ee.ImageCollection([grey, flood_v, out_v, in_v]).mosaic()
    return imgs


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--top", type=int, default=24)
    ap.add_argument("--size", type=int, default=400)
    args = ap.parse_args()
    ee.Initialize(project=PROJECT)

    every = build.read_cities(ROOT / "outputs" / "floodplain_cities_main.csv")
    build.name_cities(every, build.load_geonames())
    fast = sorted((c for c in every if (c["growth_ratio"] or 0) >= build.MIN_GROWTH),
                  key=lambda c: -(c["new_built_in_flood_km2"] or 0))
    chosen = fast[:args.top] + [c for c in every if c["name"] in EXTRA]
    OUT.mkdir(parents=True, exist_ok=True)
    imgs = frame_images()

    jobs = []
    meta = {}
    for c in chosen:
        r_km = min(30, max(8, math.sqrt((c.get("total_km2") or 300) / math.pi) * 1.25))
        region = ee.Geometry.Point([c["lon"], c["lat"]]).buffer(r_km * 1000).bounds()
        meta[c["city_id"]] = {"name": c["name"], "width_km": round(2 * r_km)}
        for y in EPOCHS:
            path = OUT / f"{c['city_id']}_{y}.jpg"
            if not path.exists():
                jobs.append((path, imgs[y], region))

    def fetch(job):
        path, im, region = job
        url = im.getThumbURL({"region": region, "dimensions": args.size, "format": "jpg"})
        urllib.request.urlretrieve(url, path)
        return path.name

    with ThreadPoolExecutor(max_workers=6) as pool:
        for i, name in enumerate(pool.map(fetch, jobs), 1):
            if i % 25 == 0 or i == len(jobs):
                print(f"{i}/{len(jobs)} frames")
    (OUT / "frames.json").write_text(json.dumps({"epochs": EPOCHS, "cities": meta}, ensure_ascii=False),
                                     encoding="utf-8")
    print(f"{len(meta)} cities × {len(EPOCHS)} epochs in {OUT}")


if __name__ == "__main__":
    main()
