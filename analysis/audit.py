"""
Visual audit (plan section 6b): 30 cities drawn at random, stratified by region. For each city,
renders a Sentinel-2 true-colour image (2020) and the same view with the flood zone and the new
built-up drawn on top, then writes dashboard/audit/index.html where a person marks each city
pass or fail and downloads the audit sheet as CSV.

    python analysis/audit.py            uses outputs/floodplain_cities_main.csv
    python analysis/audit.py --n 30 --seed 42

Needs the Earth Engine Python API (see gee/floodplain.py). The same seed always draws the same cities.
"""

import argparse
import json
import math
import time
import random
import sys
import urllib.request
from pathlib import Path

import ee

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "analysis"))
import build  # noqa: E402

OUT = ROOT / "dashboard" / "audit"
IMG = OUT / "img"
PROJECT = "ee-qandeelf2003"
GHSL = "JRC/GHSL/P2023A/"


def draw_sample(cities, n, seed):
    """Proportional to each region's share of cities, at least one per region, fixed seed."""
    rng = random.Random(seed)
    pool = [c for c in cities if (c["new_built_in_flood_km2"] or 0) >= 1]
    groups = {}
    for c in pool:
        groups.setdefault(c["world_region"] or "Unknown", []).append(c)
    quota = {r: max(1, round(n * len(cs) / len(pool))) for r, cs in groups.items()}
    while sum(quota.values()) > n:                       # trim the largest quotas first
        r = max(quota, key=lambda k: quota[k]); quota[r] -= 1
    while sum(quota.values()) < n:
        r = max(groups, key=lambda k: len(groups[k]) - quota[k]); quota[r] += 1
    sample = []
    for r in sorted(groups):
        cs = sorted(groups[r], key=lambda c: c["city_id"])
        sample += rng.sample(cs, min(quota[r], len(cs)))
    return sample


def layers():
    s2 = (ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
          .filterDate("2020-01-01", "2021-01-01")
          .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 20))
          .select(["B4", "B3", "B2"]).median())
    rgb = s2.visualize(min=0, max=2500, gamma=1.2)
    b90 = ee.Image(GHSL + "GHS_BUILT_S/1990").select("built_surface")
    b20 = ee.Image(GHSL + "GHS_BUILT_S/2020").select("built_surface")
    # Display only: read with bilinear resampling and thresholded, so edges follow smooth contours
    # instead of 100 m squares (same as the app and the time-lapse). Flood is unmasked first, so
    # "outside the flood zone" is defined everywhere.
    new = b20.subtract(b90).max(0).divide(10000).resample("bilinear")
    flood = (ee.ImageCollection("JRC/CEMS_GLOFAS/FloodHazard/v2_1").select("RP100_depth")
             .map(lambda i: i.gt(0).unmask(0).resample("bilinear")).max().gt(0.5))
    grey = s2.reduce(ee.Reducer.mean()).visualize(min=0, max=2500, palette=["000000", "ffffff"]).multiply(0.75).uint8()
    flood_v = flood.selfMask().visualize(palette=["2b83ba"], opacity=0.45)
    nb = new.gt(0.15)                                                                   # ≥15% newly built
    new_v = nb.And(flood.Not()).selfMask().visualize(palette=["f4a261"], opacity=0.9)  # new built-up outside
    newf_v = nb.And(flood).selfMask().visualize(palette=["d7191c"], opacity=0.95)      # new built-up in flood zone
    overlay = ee.ImageCollection([grey, flood_v, new_v, newf_v]).mosaic()
    return rgb, overlay


FORCE_OVERLAY = "--redraw" in sys.argv     # re-render overlays only (satellite images unchanged)


def render(city, rgb, overlay):
    lat, lon = city["lat"], city["lon"]
    r_km = min(25, max(6, math.sqrt((city.get("total_km2") or 300) / math.pi) * 1.3))
    region = ee.Geometry.Point([lon, lat]).buffer(r_km * 1000).bounds()
    paths = {}
    for tag, im in (("s2", rgb), ("ov", overlay)):
        path = IMG / f"{city['city_id']}_{tag}.jpg"
        if not path.exists() or (tag == "ov" and FORCE_OVERLAY):
            for attempt in range(5):                     # Earth Engine sometimes answers 503
                try:
                    url = im.getThumbURL({"region": region, "dimensions": 640, "format": "jpg"})
                    urllib.request.urlretrieve(url, path)
                    break
                except Exception:
                    if attempt == 4:
                        raise
                    time.sleep(5 * (attempt + 1))
        paths[tag] = f"img/{path.name}"
    return paths, r_km


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=30)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--redraw", action="store_true", help="re-render the overlay images")
    args = ap.parse_args()
    ee.Initialize(project=PROJECT)

    every = build.read_cities(ROOT / "outputs" / "floodplain_cities_main.csv")
    build.name_cities(every, build.load_geonames())
    fast = [c for c in every if (c["growth_ratio"] or 0) >= build.MIN_GROWTH]
    sample = draw_sample(fast, args.n, args.seed)
    IMG.mkdir(parents=True, exist_ok=True)
    rgb, overlay = layers()
    rows = []
    for i, c in enumerate(sample, 1):
        paths, r_km = render(c, rgb, overlay)
        print(f"{i:2}/{len(sample)} {c['name']}, {c['country']} ({c['world_region']})")
        rows.append({k: c.get(k) for k in ["city_id", "name", "country", "world_region", "lat", "lon",
                                          "pop2020", "growth_ratio", "new_built_km2", "new_built_in_flood_km2",
                                          "share_new_in_flood", "share_1990_in_flood", "share_land_in_flood",
                                          "exposure_ratio", "selection_ratio"]} | {"img": paths, "half_width_km": round(r_km, 1)})
    (OUT / "audit_data.js").write_text(
        "// Generated by analysis/audit.py. Do not edit by hand.\nwindow.AUDIT = "
        + json.dumps({"seed": args.seed, "n": len(rows), "cities": rows}, ensure_ascii=False) + ";\n",
        encoding="utf-8")
    print(f"Wrote {OUT / 'audit_data.js'} and {len(rows) * 2} images. Open dashboard/audit/index.html")


if __name__ == "__main__":
    main()
