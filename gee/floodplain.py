"""
Building into the Floodplain: the same analysis as gee/floodplain_gee.js, run from Python.

The JS script is for the Earth Engine Code Editor (paste and click Run). This file runs the
identical computation through the Earth Engine Python API, so the test cities, the global run
and the robustness variants can be run and checked without the Code Editor.
Keep the two in step: any change to the method goes into both.

One-time setup:
    pip install earthengine-api
    earthengine authenticate

Usage (from the repo root):
    python gee/floodplain.py --test                     3 test cities, prints a table, writes
                                                        outputs/test_3cities_<variant>.csv
    python gee/floodplain.py --export                   global run, Earth Engine tasks to Drive
    python gee/floodplain.py --export --variant rp500 --return-period 500
    python gee/floodplain.py --status                   list recent Earth Engine tasks
    python gee/floodplain.py --fetch                    download finished exports from Drive
                                                        into outputs/

Wide outlines ("cluster") run out of memory in one pass, so they run in two steps:
    python gee/floodplain.py --outlines --outline cluster          save 300k+ outlines as an asset
    python gee/floodplain.py --export --variant cluster --outline cluster --tile-scale 16 \
        --ucdb-asset projects/ee-qandeelf2003/assets/floodplain_outlines_cluster

Settings default to the plan's main run; each robustness variant changes one of them.
"""

import argparse
import csv
import io
import json
import sys
from pathlib import Path

import ee

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "outputs"
PROJECT = "ee-qandeelf2003"

TEST_CITIES = [("Dhaka", 90.4125, 23.8103), ("Lagos", 3.3792, 6.5244),
               ("Ho Chi Minh City", 106.6297, 10.8231)]

COLS = ["city_id", "name", "country", "world_region", "region", "lat", "lon", "pop2020",
        "built1990_km2", "built2020_km2", "growth_ratio", "new_built_km2", "new_built_in_flood_km2",
        "built1990_in_flood_km2", "land_km2", "land_in_flood_km2", "water_km2", "total_km2",
        "share_new_in_flood", "share_1990_in_flood", "share_land_in_flood",
        "exposure_ratio", "selection_ratio", "passes_filter",
        # People (GHS-POP) at the start and end year, in the city and in the flood zone.
        "pop_start", "pop_end", "pop_start_in_flood", "pop_end_in_flood",
        "share_pop_start_in_flood", "share_pop_end_in_flood", "pop_exposure_ratio"]

KM2 = 1e6
GHSL = "JRC/GHSL/P2023A/"


AQUEDUCT = "WRI/Aqueduct_Flood_Hazard_Maps/V2"


def flood_zone(cfg):
    """1 where the chosen flood map has depth > min_depth, else 0 (unmasked everywhere).

    v2_1        GloFAS v2.1 river flood (main run)
    v1          GloFAS v1 river flood (deprecated by Google; robustness check)
    aq_river    WRI Aqueduct river flood, historical baseline (WATCH, 1980), ~1 km
    v2_1_coast  GloFAS v2.1 river OR Aqueduct coastal (historical, no subsidence)
    aq_both     Aqueduct river OR Aqueduct coastal
    """
    def flag(depth):
        return ee.Image(0).where(depth.gt(cfg.min_depth), 1)

    def glofas(version):
        if version == "v1":
            return flag(ee.ImageCollection("JRC/CEMS_GLOFAS/FloodHazard/v1")
                        .filter(ee.Filter.eq("return_period", cfg.return_period)).select("depth").mosaic())
        return flag(ee.ImageCollection("JRC/CEMS_GLOFAS/FloodHazard/" + version)
                    .select(f"RP{cfg.return_period}_depth").mosaic())

    def aqueduct(kind):
        ic = (ee.ImageCollection(AQUEDUCT).filter(ee.Filter.eq("climatescenario", "historical"))
              .filter(ee.Filter.eq("returnperiod", cfg.return_period)).filter(ee.Filter.eq("floodtype", kind)))
        if kind == "inuncoast":
            ic = ic.filter(ee.Filter.eq("year", 2010)).filter(ee.Filter.eq("subsidence", "nosub"))
        return flag(ee.Image(ic.first()).select("inundation_depth"))

    v = cfg.flood_version
    if v in ("v2_1", "v1"):
        return glofas(v)
    if v == "aq_river":
        return aqueduct("inunriver")
    if v == "v2_1_coast":
        return glofas("v2_1").max(aqueduct("inuncoast"))
    if v == "aq_both":
        return aqueduct("inunriver").max(aqueduct("inuncoast"))
    raise ValueError(v)


def outlines(cfg, region):
    """City outlines from GHS-SMOD at the end year: polygons of touching 1 km cells.

    "centre": urban centres (class 30), as in the GHS-UCDB. "cluster": also the suburbs and
    peri-urban rings around them (classes 21-30), a wider outline.
    """
    smod = ee.Image(GHSL + f"GHS_SMOD_V2-0/{cfg.year_end}").select("smod_code")
    urban = smod.eq(30) if cfg.outline == "centre" else smod.gte(21)
    return urban.selfMask().reduceToVectors(
        geometry=region, crs=smod.projection(), scale=1000, geometryType="polygon",
        eightConnected=False, labelProperty="uc", maxPixels=1e10)


def outlines_asset_id(cfg):
    return f"projects/{cfg.project}/assets/floodplain_outlines_{cfg.outline}"


def run_outlines(cfg, region=None, dry=False):
    """Step 1 of a two-step run: save the outlines of (roughly) 300k+ cities as a table asset.

    The global "cluster" run fails in one pass ("User memory limit exceeded"): there are many
    more cluster polygons than centres. Summing 100 m population over all of them also failed,
    so here people are summed on the 1 km SMOD grid in the same pass that draws the polygons
    (reduceToVectors with a sum band). Polygons under 90% of min_pop are dropped; step 2 applies
    the exact 100 m filter. Step 2:
        --export --variant cluster --outline cluster --ucdb-asset <this asset> --tile-scale 16
    """
    region = region or ee.Geometry.BBox(-180, -60, 180, 78)
    smod = ee.Image(GHSL + f"GHS_SMOD_V2-0/{cfg.year_end}").select("smod_code")
    urban = smod.eq(30) if cfg.outline == "centre" else smod.gte(21)
    pop_1km = (ee.Image(GHSL + "GHS_POP/2020").select("population_count")
               .reduceResolution(reducer=ee.Reducer.sum().unweighted(), maxPixels=1024)
               .reproject(smod.projection()))
    polys = ee.Image.cat([urban.selfMask().rename("uc"), pop_1km.updateMask(urban).rename("pop")]).reduceToVectors(
        geometry=region, crs=smod.projection(), scale=1000, geometryType="polygon",
        eightConnected=False, labelProperty="uc", reducer=ee.Reducer.sum(), maxPixels=1e10,
        tileScale=cfg.tile_scale)
    keep = polys.filter(ee.Filter.gte("sum", 0.9 * cfg.min_pop)).map(
        lambda f: ee.Feature(f.geometry(), {"pop2020_1km": f.get("sum")}))
    if dry:
        return keep
    asset = outlines_asset_id(cfg)
    try:
        ee.data.deleteAsset(asset)
        print("replaced existing", asset)
    except Exception:
        pass
    t = ee.batch.Export.table.toAsset(collection=keep, description="floodplain_outlines_" + cfg.outline,
                                      assetId=asset)
    t.start()
    print("started", t.config["description"], t.id, "->", asset)


def build(cfg, test):
    """Returns (cities FeatureCollection, summary FeatureCollection, layers dict)."""
    b_start = ee.Image(GHSL + f"GHS_BUILT_S/{cfg.year_start}").select("built_surface")
    b_end = ee.Image(GHSL + f"GHS_BUILT_S/{cfg.year_end}").select("built_surface")
    pop2020 = ee.Image(GHSL + "GHS_POP/2020").select("population_count")
    p_start = ee.Image(GHSL + f"GHS_POP/{cfg.year_start}").select("population_count")
    p_end = ee.Image(GHSL + f"GHS_POP/{cfg.year_end}").select("population_count")
    proj = b_end.projection()

    # Flood zone from the chosen map (see flood_zone); painted onto a constant image, no partial masks.
    flood = flood_zone(cfg).rename("flood")

    new_built = b_end.subtract(b_start).max(0)
    cell = ee.Image.pixelArea()

    # Permanent water: painted onto a constant (fully unmasked) image, then the 30 m pixels are
    # averaged into each 100 m GHSL cell. See the JS script for why.
    gsw = ee.Image("JRC/GSW1_4/GlobalSurfaceWater").select("occurrence")
    water = (ee.Image(0).where(gsw.gte(cfg.perm_water), 1)
             .setDefaultProjection(gsw.projection())
             .reduceResolution(reducer=ee.Reducer.mean(), maxPixels=1024)
             .reproject(proj).rename("water"))
    land = cell.multiply(ee.Image(1).subtract(water))

    stack = ee.Image.cat([
        b_start.rename("built1990"), b_end.rename("built2020"), new_built.rename("newBuilt"),
        new_built.multiply(flood).rename("newBuiltFlood"), b_start.multiply(flood).rename("built1990Flood"),
        land.rename("area"), land.multiply(flood).rename("areaFlood"),
        cell.multiply(water).rename("water"), cell.rename("total"), pop2020.rename("pop2020"),
        p_start.rename("popStart"), p_end.rename("popEnd"),
        p_start.multiply(flood).rename("popStartFlood"), p_end.multiply(flood).rename("popEndFlood"),
    ])

    world = ee.Geometry.BBox(-180, -60, 180, 78)
    pts = ee.FeatureCollection([ee.Feature(ee.Geometry.Point([lon, lat]), {"name": n})
                                for n, lon, lat in TEST_CITIES])
    region = pts.geometry().buffer(150000).bounds() if test else world
    centres = (ee.FeatureCollection(cfg.ucdb_asset).filterBounds(region) if cfg.ucdb_asset
               else outlines(cfg, region))
    if test:
        centres = (ee.Join.saveFirst("pt")
                   .apply(centres, pts, ee.Filter.intersects(leftField=".geo", rightField=".geo"))
                   .map(lambda f: f.set("name", ee.Feature(f.get("pt")).get("name")).set("pt", None)))

    stats = stack.reduceRegions(collection=centres, reducer=ee.Reducer.sum(), crs=proj, scale=100,
                                tileScale=cfg.tile_scale)

    def ratio(a, b):
        return ee.Algorithms.If(ee.Number(b).gt(0), ee.Number(a).divide(b), None)

    def or_zero(x):
        return ee.Number(ee.Algorithms.If(x, x, 0))

    def metrics(f):
        b90, b20 = f.getNumber("built1990"), f.getNumber("built2020")
        nb, nbf, b90f = f.getNumber("newBuilt"), f.getNumber("newBuiltFlood"), f.getNumber("built1990Flood")
        area, areaf = f.getNumber("area"), f.getNumber("areaFlood")
        s_new, s_old, s_land = ratio(nbf, nb), ratio(b90f, b90), ratio(areaf, area)
        c = f.geometry().centroid(100)
        lon, lat = ee.Number(c.coordinates().get(0)), ee.Number(c.coordinates().get(1))
        growth = b20.divide(b90)
        pop = f.getNumber("pop2020").round()
        ps, pe = f.getNumber("popStart"), f.getNumber("popEnd")
        psf, pef = f.getNumber("popStartFlood"), f.getNumber("popEndFlood")
        sp_start, sp_end = ratio(psf, ps), ratio(pef, pe)
        return ee.Feature(c, {
            "city_id": ee.String("uc_").cat(lat.format("%.3f")).cat("_").cat(lon.format("%.3f")),
            "name": f.get("name"), "pop2020": pop,
            "built1990_km2": b90.divide(KM2), "built2020_km2": b20.divide(KM2), "growth_ratio": growth,
            "new_built_km2": nb.divide(KM2), "new_built_in_flood_km2": nbf.divide(KM2),
            "built1990_in_flood_km2": b90f.divide(KM2), "land_km2": area.divide(KM2),
            "land_in_flood_km2": areaf.divide(KM2), "water_km2": f.getNumber("water").divide(KM2),
            "total_km2": f.getNumber("total").divide(KM2),
            "share_new_in_flood": s_new, "share_1990_in_flood": s_old, "share_land_in_flood": s_land,
            "exposure_ratio": ee.Algorithms.If(or_zero(s_old).gt(0), or_zero(s_new).divide(s_old), None),
            "selection_ratio": ee.Algorithms.If(or_zero(s_land).gt(0), or_zero(s_new).divide(s_land), None),
            "passes_filter": pop.gte(cfg.min_pop).And(growth.gte(cfg.min_growth)),
            "pop_start": ps.round(), "pop_end": pe.round(),
            "pop_start_in_flood": psf.round(), "pop_end_in_flood": pef.round(),
            "share_pop_start_in_flood": sp_start, "share_pop_end_in_flood": sp_end,
            "pop_exposure_ratio": ee.Algorithms.If(or_zero(sp_start).gt(0),
                                                   or_zero(sp_end).divide(sp_start), None),
            "lon": lon, "lat": lat,
        })

    cities = stats.filter(ee.Filter.gt("built1990", 0)).map(metrics)
    if not test:
        cities = cities.filter(ee.Filter.gte("pop2020", cfg.min_pop))

    def add_admin(fc, table, key, props):
        def setp(f):
            adm = ee.Feature(f.get(key))
            return f.set({k: adm.get(v) for k, v in props.items()}).set(key, None)
        return (ee.Join.saveFirst(key)
                .apply(fc, table, ee.Filter.intersects(leftField=".geo", rightField=".geo", maxError=100))
                .map(setp))

    cities = add_admin(cities, ee.FeatureCollection("USDOS/LSIB_SIMPLE/2017"), "lsib",
                       {"country": "country_na", "world_region": "wld_rgn"})
    cities = add_admin(cities, ee.FeatureCollection("FAO/GAUL/2025/level1"), "gaul", {"region": "GAUL1_NAME"})

    main = cities.filter(ee.Filter.eq("passes_filter", 1))
    tot = {k: ee.Number(main.aggregate_sum(k)) for k in
           ["new_built_km2", "new_built_in_flood_km2", "built1990_km2", "built1990_in_flood_km2",
            "land_km2", "land_in_flood_km2", "pop_start", "pop_end", "pop_start_in_flood",
            "pop_end_in_flood"]}
    s_new = tot["new_built_in_flood_km2"].divide(tot["new_built_km2"])
    s_old = tot["built1990_in_flood_km2"].divide(tot["built1990_km2"])
    s_land = tot["land_in_flood_km2"].divide(tot["land_km2"])
    summary = ee.FeatureCollection([ee.Feature(None, {
        "variant": cfg.variant, "year_start": cfg.year_start, "year_end": cfg.year_end,
        "return_period": cfg.return_period, "flood_version": cfg.flood_version, "outline": cfg.outline, "min_depth_m": cfg.min_depth, "min_growth": cfg.min_growth,
        "perm_water": cfg.perm_water, "n_cities": main.size(), "n_cities_300k": cities.size(),
        "new_built_km2": tot["new_built_km2"], "new_built_in_flood_km2": tot["new_built_in_flood_km2"],
        "share_new_in_flood": s_new, "share_1990_in_flood": s_old, "share_land_in_flood": s_land,
        "exposure_ratio": s_new.divide(s_old), "selection_ratio": s_new.divide(s_land),
        "cities_exposure_gt_1": main.filter(ee.Filter.gt("exposure_ratio", 1)).size(),
        "pop_start": tot["pop_start"], "pop_end": tot["pop_end"],
        "pop_start_in_flood": tot["pop_start_in_flood"], "pop_end_in_flood": tot["pop_end_in_flood"],
        "pop_exposure_ratio": tot["pop_end_in_flood"].divide(tot["pop_end"])
                              .divide(tot["pop_start_in_flood"].divide(tot["pop_start"])),
    })])
    return cities, summary, {"flood": flood, "water": water, "new_built": new_built}


def run_test(cfg):
    cities, summary, _ = build(cfg, test=True)
    rows = [f["properties"] for f in cities.getInfo()["features"]]
    OUT.mkdir(exist_ok=True)
    path = OUT / f"test_3cities_{cfg.variant}.csv"
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    keys = ["growth_ratio", "share_1990_in_flood", "share_new_in_flood", "share_land_in_flood",
            "exposure_ratio", "selection_ratio", "land_km2", "water_km2", "total_km2"]
    print(f"{'city':18}" + "".join(f"{k[:14]:>15}" for k in keys))
    for r in rows:
        print(f"{r['name']:18}" + "".join(f"{(r.get(k) if r.get(k) is not None else float('nan')):15.3f}" for k in keys))
        gap = r["land_km2"] + r["water_km2"] - r["total_km2"]
        print(f"{'':18}land + water - total = {gap:+.3f} km²  passes_filter={r['passes_filter']}  "
              f"{r.get('country')} / {r.get('world_region')}")
    print("summary:", json.dumps(summary.first().getInfo()["properties"], indent=None))
    print(f"wrote {path}")


def run_export(cfg):
    cities, summary, _ = build(cfg, test=False)
    tag = "_" + cfg.variant
    t1 = ee.batch.Export.table.toDrive(collection=cities.sort("new_built_in_flood_km2", False),
                                       description="floodplain_cities" + tag, folder=cfg.drive_folder,
                                       fileFormat="CSV", selectors=COLS)
    t2 = ee.batch.Export.table.toDrive(collection=summary, description="floodplain_summary" + tag,
                                       folder=cfg.drive_folder, fileFormat="CSV")
    for t in (t1, t2):
        t.start()
        print("started", t.config["description"], t.id)


EPOCHS = list(range(1975, 2030, 5))   # GHSL epochs; 2025 is GHSL's projection


def run_timeseries(cfg):
    """Built-up per city, inside and outside the flood zone, for every GHSL epoch 1975–2025.
    Same city outlines (SMOD of year_end) and flood map as the main run. Feeds the time-lapse."""
    cities, _, lay = build(cfg, test=cfg.test)
    flood = lay["flood"]
    proj = ee.Image(GHSL + "GHS_BUILT_S/2020").projection()
    bands = []
    for y in EPOCHS:
        b = ee.Image(GHSL + f"GHS_BUILT_S/{y}").select("built_surface")
        bands += [b.rename(f"b{y}"), b.multiply(flood).rename(f"f{y}")]
    stack = ee.Image.cat(bands)
    # Reuse the city outlines: rebuild them exactly as build() does, keyed by city_id.
    smod = ee.Image(GHSL + f"GHS_SMOD_V2-0/{cfg.year_end}").select("smod_code")
    pts = ee.FeatureCollection([ee.Feature(ee.Geometry.Point([lon, lat]), {"name": n})
                                for n, lon, lat in TEST_CITIES])
    region = pts.geometry().buffer(150000).bounds() if cfg.test else ee.Geometry.BBox(-180, -60, 180, 78)
    centres = smod.eq(30).selfMask().reduceToVectors(
        geometry=region, crs=smod.projection(), scale=1000, geometryType="polygon",
        eightConnected=False, labelProperty="uc", maxPixels=1e10)

    def with_id(f):
        c = f.geometry().centroid(100)
        lon, lat = ee.Number(c.coordinates().get(0)), ee.Number(c.coordinates().get(1))
        return f.set("city_id", ee.String("uc_").cat(lat.format("%.3f")).cat("_").cat(lon.format("%.3f")))

    keep = cities.aggregate_array("city_id")
    centres = centres.map(with_id).filter(ee.Filter.inList("city_id", keep))
    sums = stack.reduceRegions(collection=centres, reducer=ee.Reducer.sum(), crs=proj, scale=100,
                               tileScale=cfg.tile_scale)

    def to_km2(f):
        props = {"city_id": f.get("city_id")}
        for y in EPOCHS:
            props[f"built{y}_km2"] = f.getNumber(f"b{y}").divide(KM2)
            props[f"flood{y}_km2"] = f.getNumber(f"f{y}").divide(KM2)
        return ee.Feature(None, props)

    out = sums.map(to_km2)
    cols = ["city_id"] + [f"{k}{y}_km2" for y in EPOCHS for k in ("built", "flood")]
    if cfg.test:
        for f in out.getInfo()["features"]:
            p = f["properties"]
            print(p["city_id"], " ".join(f"{y}:{p[f'flood{y}_km2']:.0f}/{p[f'built{y}_km2']:.0f}" for y in EPOCHS))
        return
    t = ee.batch.Export.table.toDrive(collection=out, description="floodplain_timeseries_" + cfg.variant,
                                      folder=cfg.drive_folder, fileFormat="CSV", selectors=cols)
    t.start()
    print("started", t.config["description"], t.id)


def status():
    for t in ee.data.getTaskList()[:15]:
        print(f"{t['state']:10} {t.get('description', ''):34} {t['id']}  {t.get('error_message', '')}")


def fetch(folder):
    """Download floodplain_*.csv from the Drive folder into outputs/ (newest copy of each name)."""
    import google.auth.transport.requests as tr
    s = tr.AuthorizedSession(ee.data.get_persistent_credentials())
    q = "name contains 'floodplain_' and mimeType='text/csv' and trashed=false"
    files = s.get("https://www.googleapis.com/drive/v3/files",
                  params={"q": q, "orderBy": "modifiedTime desc", "fields": "files(id,name,modifiedTime)",
                          "pageSize": 100}).json().get("files", [])
    seen = set()
    OUT.mkdir(exist_ok=True)
    for f in files:
        if f["name"] in seen:
            continue
        seen.add(f["name"])
        data = s.get(f"https://www.googleapis.com/drive/v3/files/{f['id']}", params={"alt": "media"}).content
        (OUT / f["name"]).write_bytes(data)
        print(f"downloaded {f['name']} ({len(data):,} bytes, {f['modifiedTime']})")
    if not seen:
        print("No floodplain_*.csv files in Drive yet.")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--test", action="store_true")
    ap.add_argument("--export", action="store_true")
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--fetch", action="store_true")
    ap.add_argument("--timeseries", action="store_true", help="built-up per GHSL epoch 1975-2025 (time-lapse)")
    ap.add_argument("--outlines", action="store_true",
                    help="step 1 of a two-step run: save 300k+ city outlines (--outline) as a table asset")
    ap.add_argument("--project", default=PROJECT)
    ap.add_argument("--variant", default="main")
    ap.add_argument("--year-start", type=int, default=1990)
    ap.add_argument("--year-end", type=int, default=2020)
    ap.add_argument("--min-pop", type=int, default=300000)
    ap.add_argument("--min-growth", type=float, default=2)
    ap.add_argument("--perm-water", type=int, default=90)
    ap.add_argument("--return-period", type=int, default=100)
    ap.add_argument("--min-depth", type=float, default=0)
    ap.add_argument("--flood-version", default="v2_1", choices=["v2_1", "v1", "aq_river", "v2_1_coast", "aq_both"])
    ap.add_argument("--ucdb-asset", default=None)
    ap.add_argument("--outline", default="centre", choices=["centre", "cluster"],
                    help="city outline: urban centre (default) or urban cluster incl. suburbs")
    ap.add_argument("--drive-folder", default="floodplain")
    ap.add_argument("--tile-scale", type=int, default=4)
    cfg = ap.parse_args()
    ee.Initialize(project=cfg.project)
    if cfg.timeseries:
        run_timeseries(cfg)
        return
    if cfg.outlines:
        run_outlines(cfg)
        return
    if cfg.test:
        run_test(cfg)
    if cfg.export:
        run_export(cfg)
    if cfg.status:
        status()
    if cfg.fetch:
        fetch(cfg.drive_folder)
    if not (cfg.test or cfg.export or cfg.status or cfg.fetch or cfg.outlines):
        ap.print_help()


if __name__ == "__main__":
    main()
