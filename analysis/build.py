"""
Step 6 and everything after it: name the cities, run the sanity checks, compute the global
numbers with a bootstrap interval, build the robustness table, and write the dashboard data.

Standard library only. Run from the repo root:

    python analysis/build.py            real results from outputs/*.csv
    python analysis/build.py --sample   made-up numbers, to preview the dashboard

Inputs  outputs/floodplain_cities_<variant>.csv   (Earth Engine export, one per variant)
        outputs/floodplain_summary_<variant>.csv  (optional, used for variant settings)
Output  dashboard/data/data.js                    (loaded by dashboard/index.html)
        outputs/sanity_report.md                  (checks from plan section 6c)

City names come from GeoNames (cities with 15,000+ people, CC BY 4.0, www.geonames.org),
downloaded once into analysis/cache/. See name_cities() for how centres are matched to places.
Sample mode uses Natural Earth populated places (public domain) for its made-up cities.
"""

import argparse
import csv
import json
import math
import random
import sys
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "outputs"
CACHE = ROOT / "analysis" / "cache" / "ne_places.geojson"
DATA_JS = ROOT / "dashboard" / "data" / "data.js"
GEONAMES = ROOT / "analysis" / "cache" / "cities15000.zip"
GEONAMES_URL = "https://download.geonames.org/export/dump/cities15000.zip"
NE_URL = ("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/"
          "geojson/ne_10m_populated_places_simple.geojson")

BOOTSTRAP_N = 2000
SEED = 42
KNOWN_CASES = ["Dhaka", "Lagos", "Ho Chi Minh City"]

NUM_COLS = ["lat", "lon", "pop2020", "built1990_km2", "built2020_km2", "growth_ratio",
            "new_built_km2", "new_built_in_flood_km2", "built1990_in_flood_km2", "land_km2",
            "land_in_flood_km2", "share_new_in_flood", "share_1990_in_flood",
            "share_land_in_flood", "exposure_ratio", "selection_ratio", "water_km2", "total_km2",
            # People (GHS-POP), start and end year; empty in exports made before these columns.
            "pop_start", "pop_end", "pop_start_in_flood", "pop_end_in_flood",
            "share_pop_start_in_flood", "share_pop_end_in_flood", "pop_exposure_ratio"]

# Human-readable labels for the robustness variants (plan table 6a).
VARIANT_LABELS = {
    "main": "Main run (RP100, GloFAS v2.1, >0 m, 1990–2020, SMOD, ≥2×)",
    "v1": "Flood map: GloFAS v1",
    "rp10": "Return period RP10",
    "rp500": "Return period RP500",
    "aq_river": "Flood map: WRI Aqueduct river (~1 km)",
    "coast": "Flood map: GloFAS river + Aqueduct coastal",
    "aq_both": "Flood map: Aqueduct river + coastal",
    "depth05": "Depth cut-off > 0.5 m",
    "w2000": "Time window 2000–2020 (same cities)",
    "w2025": "Time window 2020–2025 (same cities; 2025 built-up is GHSL's projection)",
    "cluster": "City outlines: SMOD urban clusters incl. suburbs (UCDB stand-in)",
    "growth15": "Growth filter ≥ 1.5×",
    "growth0": "All 300k+ cities (no growth filter)",
    "no_china": "Main run without China (East Asia is ~¾ of the exposed area)",
}

# Bootstrap schemes reported next to the main interval (see bootstrap_e).
BOOTSTRAP_SCHEMES = {"city": "Cities resampled (main)",
                     "region": "Stratified by world region",
                     "country": "Whole countries resampled (cluster)"}


# ---------------------------------------------------------------- places and names

def load_places():
    if not CACHE.exists():
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading Natural Earth populated places to {CACHE} ...")
        urllib.request.urlretrieve(NE_URL, CACHE)
    feats = json.loads(CACHE.read_text(encoding="utf-8"))["features"]
    places = []
    for f in feats:
        p = f["properties"]
        places.append({
            "name": p.get("nameascii") or p.get("name"),
            "country": p.get("adm0name"),
            "lat": float(p["latitude"]),
            "lon": float(p["longitude"]),
            "pop": float(p.get("pop_max") or 0),
        })
    return places


def load_geonames():
    import zipfile
    if not GEONAMES.exists():
        GEONAMES.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading GeoNames cities15000 to {GEONAMES} ...")
        urllib.request.urlretrieve(GEONAMES_URL, GEONAMES)
    with zipfile.ZipFile(GEONAMES) as z:
        text = z.read("cities15000.txt").decode("utf-8")
    places = []
    for line in text.splitlines():
        f = line.split("\t")
        places.append({"id": f[0], "name": f[1], "lat": float(f[4]), "lon": float(f[5]),
                       "pop": float(f[14] or 0)})
    return places


def km(lat1, lon1, lat2, lon2):
    r = math.radians
    a = (math.sin(r(lat2 - lat1) / 2) ** 2
         + math.cos(r(lat1)) * math.cos(r(lat2)) * math.sin(r(lon2 - lon1) / 2) ** 2)
    return 12742 * math.asin(math.sqrt(a))


def name_cities(cities, places):
    """Give each urban centre a unique place name from Natural Earth.

    Bigger cities choose first. A centre takes the largest unused place inside its rough radius
    (from its area), else the nearest unused place within 30 km. A place name is used once, so a
    satellite town is never labelled with its big neighbour's name; if nothing is left it becomes
    "Urban centre near <nearest place>".
    """
    key = lambda p: p.get("id") or p["name"]
    used = set()
    order = sorted(cities, key=lambda c: -(c.get("pop2020") or 0))
    taken_names = {c["name"] for c in order if c.get("name")}
    for p in places:
        if p["name"] in taken_names:
            used.add(key(p))
    for c in order:
        if c.get("name"):
            continue
        area = c.get("total_km2") or c.get("land_km2") or 300
        radius = math.sqrt(area / math.pi) + 5
        near = []
        for p in places:
            if abs(p["lat"] - c["lat"]) > 1 or abs(p["lon"] - c["lon"]) > 1.2:
                continue
            d = km(c["lat"], c["lon"], p["lat"], p["lon"])
            if d <= 60:
                near.append((d, p))
        inside = sorted((x for x in near if x[0] <= radius and key(x[1]) not in used),
                        key=lambda x: -x[1]["pop"])
        close = sorted((x for x in near if x[0] <= 30 and key(x[1]) not in used), key=lambda x: x[0])
        pick = (inside or close or [None])[0]
        if pick:
            c["name"] = pick[1]["name"]
            used.add(key(pick[1]))
        elif near:
            c["name"] = "Urban centre near " + min(near, key=lambda x: x[0])[1]["name"]
            c["name_is_fallback"] = True
        else:
            where = ", ".join(x for x in [c.get("region"), c.get("country")] if x)
            c["name"] = f"Urban centre in {where}" if where else c["city_id"]
            c["name_is_fallback"] = True


# ---------------------------------------------------------------- reading the exports

def to_num(v):
    if v is None:
        return None
    v = v.strip().replace(",", "")   # Code Editor chart downloads use thousands separators
    if v == "" or v.lower() in ("null", "nan", "none"):
        return None
    return float(v)


# LSIB wld_rgn values are abbreviated; show them in full.
REGION_NAMES = {
    "S Asia": "South Asia", "SW Asia": "Southwest Asia", "N Asia": "North Asia", "SE Asia": "Southeast Asia", "E Asia": "East Asia",
    "C Asia": "Central Asia", "Near East": "Middle East", "Eurasia": "Eurasia",
    "N America": "North America", "S America": "South America", "Cntrl Am": "Central America",
    "Caribbean": "Caribbean", "Africa": "Africa", "Europe": "Europe", "Oceania": "Oceania",
}

MIN_GROWTH = 2.0   # plan: built-up at least doubled
# A city's E divides by its 1990 flood-zone built-up. Below 1 km² that base is too small for
# the ratio to mean much (Indore: E 10 from a share that rounds to 0%). Such cities keep their E
# in the table but are flagged, and get a separate count. Global E is unaffected (summed areas).
MIN_BASE_KM2 = 1.0
# E = s_new / s_old can never exceed 1 / s_old. When nearly all of the 1990 city already sat in
# the flood zone (delta cities such as Changzhou or Can Tho), E is pinned near 1 by construction
# and "no change" would be the wrong reading: the city has almost nowhere else to build. Such
# cities are flagged "capped" and labelled separately. Global E is unaffected (summed areas).
CAPPED_SHARE = 0.9
PEOPLE_PENDING = ("People in the flood zone: not in this export. The current outputs/*.csv predate "
                  "the GHS-POP columns; re-run the main export (gee/floodplain.py --export) to add them.")


def read_cities(path):
    rows = []
    with open(path, newline="", encoding="utf-8") as fh:
        for raw in csv.DictReader(fh):
            r = {k.strip().lower(): v for k, v in raw.items() if k}
            c = {k: (r.get(k) or None) for k in ["city_id", "name", "country", "world_region", "region"]}
            c["world_region"] = REGION_NAMES.get(c["world_region"], c["world_region"])
            for k in NUM_COLS:
                c[k] = to_num(r.get(k))
            if not c["city_id"]:
                c["city_id"] = f"uc_{c['lat']:.3f}_{c['lon']:.3f}"
            rows.append(c)
    return rows


def read_summary(path):
    if not path.exists():
        return {}
    with open(path, newline="", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    return rows[0] if rows else {}


# ---------------------------------------------------------------- metrics

def global_metrics(cities):
    s = lambda k: sum(c[k] or 0 for c in cities)
    new, new_f = s("new_built_km2"), s("new_built_in_flood_km2")
    old, old_f = s("built1990_km2"), s("built1990_in_flood_km2")
    land, land_f = s("land_km2"), s("land_in_flood_km2")
    s_new = new_f / new if new else None
    s_old = old_f / old if old else None
    s_land = land_f / land if land else None
    return {
        "n_cities": len(cities),
        "new_built_km2": new,
        "new_built_in_flood_km2": new_f,
        "share_new_in_flood": s_new,
        "share_1990_in_flood": s_old,
        "share_land_in_flood": s_land,
        "exposure_ratio": s_new / s_old if s_new is not None and s_old else None,
        "selection_ratio": s_new / s_land if s_new is not None and s_land else None,
        "cities_exposure_gt_1": sum(1 for c in cities if (c["exposure_ratio"] or 0) > 1),
        "cities_with_e": sum(1 for c in cities if c["exposure_ratio"] is not None),
        "cities_reliable": sum(1 for c in cities if c["exposure_ratio"] is not None and e_reliable(c)),
        "cities_reliable_gt_1": sum(1 for c in cities if (c["exposure_ratio"] or 0) > 1 and e_reliable(c)),
        "cities_capped": sum(1 for c in cities if e_capped(c)),
        **people_metrics(cities),
    }


def people_metrics(cities):
    """People living in the flood zone, start vs end year (None when the export has no people columns)."""
    if not cities or any(c.get("pop_end_in_flood") is None for c in cities):
        return {"pop_start": None, "pop_end": None, "pop_start_in_flood": None, "pop_end_in_flood": None,
                "pop_exposure_ratio": None, "share_new_pop_in_flood": None}
    s = lambda k: sum(c[k] for c in cities)
    ps, pe, psf, pef = s("pop_start"), s("pop_end"), s("pop_start_in_flood"), s("pop_end_in_flood")
    return {"pop_start": ps, "pop_end": pe, "pop_start_in_flood": psf, "pop_end_in_flood": pef,
            # Above 1: a larger share of the cities' people lives in the flood zone than at the start.
            "pop_exposure_ratio": (pef / pe) / (psf / ps) if ps and pe and psf else None,
            # Of the people the cities added, the share who live in the flood zone.
            "share_new_pop_in_flood": (pef - psf) / (pe - ps) if pe != ps else None}


def e_capped(c):
    return (c.get("share_1990_in_flood") or 0) >= CAPPED_SHARE


def e_reliable(c):
    return (c.get("built1990_in_flood_km2") or 0) >= MIN_BASE_KM2


def summed_e(cities):
    """Global E from summed areas; same number as global_metrics()["exposure_ratio"], but faster."""
    new = new_f = old = old_f = 0.0
    for c in cities:
        new += c["new_built_km2"] or 0
        new_f += c["new_built_in_flood_km2"] or 0
        old += c["built1990_km2"] or 0
        old_f += c["built1990_in_flood_km2"] or 0
    if not new or not old or not old_f:
        return None
    return (new_f / new) / (old_f / old)


def group_by(cities, key):
    groups = {}
    for c in cities:
        groups.setdefault(c.get(key) or "Unknown", []).append(c)
    return list(groups.values())


def bootstrap_e(cities, n=BOOTSTRAP_N, seed=SEED, scheme="city"):
    """95% percentile interval for global E (plan section 5).

    scheme="city"     resample cities with replacement (the plan's original interval)
    scheme="region"   stratified: resample cities within each world region, keeping each region's
                      city count fixed, so the regional mix (three quarters East Asia) cannot drift
    scheme="country"  cluster: resample whole countries with replacement. Cities in one country
                      share rivers, data quirks and planning rules, so they are not independent;
                      this is the most cautious interval and shows how much one country drives E
    """
    rng = random.Random(seed)
    if scheme == "city":
        groups = [cities]
    elif scheme == "region":
        groups = group_by(cities, "world_region")
    elif scheme == "country":
        clusters = group_by(cities, "country")
    else:
        raise ValueError(f"unknown bootstrap scheme: {scheme}")
    vals = []
    for _ in range(n):
        if scheme == "country":
            sample = [c for _ in clusters for c in clusters[rng.randrange(len(clusters))]]
        else:
            sample = [g[rng.randrange(len(g))] for g in groups for _ in g]
        e = summed_e(sample)
        if e is not None:
            vals.append(e)
    vals.sort()
    if not vals:
        return None, None
    return vals[int(0.025 * len(vals))], vals[int(0.975 * len(vals)) - 1]


def by_region(cities):
    out = []
    for cs in group_by(cities, "world_region"):
        g = global_metrics(cs)
        out.append({"region": cs[0].get("world_region") or "Unknown", "n_cities": g["n_cities"],
                    "new_built_in_flood_km2": g["new_built_in_flood_km2"],
                    "exposure_ratio": g["exposure_ratio"],
                    "cities_exposure_gt_1": g["cities_exposure_gt_1"]})
    return sorted(out, key=lambda r: -r["new_built_in_flood_km2"])


SIZE_BANDS = [("300k–1M", 3e5, 1e6), ("1–5M", 1e6, 5e6), ("5M+", 5e6, float("inf"))]


def by_size(cities):
    """Same metrics per 2020 population band (plan W5: breakdown by city size)."""
    out = []
    for label, lo, hi in SIZE_BANDS:
        cs = [c for c in cities if lo <= (c.get("pop2020") or 0) < hi]
        if not cs:
            continue
        g = global_metrics(cs)
        out.append({"band": label, "n_cities": g["n_cities"],
                    "new_built_in_flood_km2": g["new_built_in_flood_km2"],
                    "share_new_in_flood": g["share_new_in_flood"],
                    "exposure_ratio": g["exposure_ratio"], "selection_ratio": g["selection_ratio"],
                    "cities_exposure_gt_1": g["cities_exposure_gt_1"], "cities_with_e": g["cities_with_e"]})
    return out


def city_note(c):
    if e_capped(c):
        return f"{100 * c['share_1990_in_flood']:.0f}% of 1990 city already in flood zone: E capped near 1"
    if c.get("exposure_ratio") is not None and not e_reliable(c):
        return f"under {MIN_BASE_KM2:g} km² in flood zone in 1990: E not reliable"
    return ""


def fmt_ci(ci):
    return "–" if ci["low"] is None else f"{ci['low']:.3f}–{ci['high']:.3f}"


def results_tables(main_cities, regions, sizes, n_top=20, summary=None, robustness=None):
    """Markdown tables for the report: top 20, by region, by city size (outputs/results_tables.md)."""
    f = lambda v, d=2: "–" if v is None else f"{v:.{d}f}"
    L = ["# Results tables (generated by analysis/build.py)", ""]
    if summary and summary.get("e_ci"):
        L += ["## Uncertainty in global E", "",
              f"Global E = {f(summary['exposure_ratio'], 3)}. 95% percentile intervals from "
              f"{BOOTSTRAP_N} bootstrap resamples, three ways ({len(main_cities)} cities, "
              f"{summary['n_countries']} countries):", "",
              "| Resampling scheme | 95% interval |", "|---|---|"]
        L += [f"| {label} | {fmt_ci(summary['e_ci'][s])} |" for s, label in BOOTSTRAP_SCHEMES.items()]
        nc = next((r for r in robustness or [] if r["variant"] == "no_china"), None)
        if nc:
            L += ["", f"Without China: {nc['n_cities']} cities, E = {f(nc['exposure_ratio'], 3)} "
                  f"(95% interval {f(nc['ci_low'], 3)}–{f(nc['ci_high'], 3)}, cities resampled)."]
        L.append("")
    L += [
         f"## Top {n_top} by new built-up in the flood zone, 1990–2020", "",
         "| # | City | Country | Pop. 2020 (M) | Growth | New km² in flood zone | Share of new in flood zone | E | S | Note |",
         "|---|---|---|---|---|---|---|---|---|---|"]
    for c in main_cities[:n_top]:
        L.append(f"| {c['rank']} | {c.get('name') or c['city_id']} | {c.get('country') or ''} | "
                 f"{f((c.get('pop2020') or 0) / 1e6, 1)} | {f(c.get('growth_ratio'), 1)}× | "
                 f"{f(c.get('new_built_in_flood_km2'), 0)} | {f(100 * (c.get('share_new_in_flood') or 0), 0)}% | "
                 f"{f(c.get('exposure_ratio'))} | {f(c.get('selection_ratio'))} | {city_note(c)} |")
    L += ["", "## By region (E from summed areas)", "",
          "| Region | Cities | New km² in flood zone | E | Cities with E > 1 |", "|---|---|---|---|---|"]
    L += [f"| {r['region']} | {r['n_cities']} | {f(r['new_built_in_flood_km2'], 0)} | {f(r['exposure_ratio'])} | "
          f"{r['cities_exposure_gt_1']} |" for r in regions]
    L += ["", "## By city size (2020 population)", "",
          "| Size | Cities | New km² in flood zone | Share of new in flood zone | E | S | Cities with E > 1 |",
          "|---|---|---|---|---|---|---|"]
    L += [f"| {r['band']} | {r['n_cities']} | {f(r['new_built_in_flood_km2'], 0)} | "
          f"{f(100 * (r['share_new_in_flood'] or 0), 0)}% | {f(r['exposure_ratio'])} | {f(r['selection_ratio'])} | "
          f"{r['cities_exposure_gt_1']} of {r['cities_with_e']} |" for r in sizes]
    g = people_metrics(main_cities)
    if g["pop_end_in_flood"] is None:
        L += ["", "## People in the flood zone", "", PEOPLE_PENDING]
    else:
        M = lambda v: f"{v / 1e6:.1f} M"
        L += ["", "## People in the flood zone (GHS-POP, same cities)", "",
              f"In 1990, {M(g['pop_start_in_flood'])} of {M(g['pop_start'])} people "
              f"({100 * g['pop_start_in_flood'] / g['pop_start']:.0f}%) lived in the flood zone; in 2020, "
              f"{M(g['pop_end_in_flood'])} of {M(g['pop_end'])} "
              f"({100 * g['pop_end_in_flood'] / g['pop_end']:.0f}%). "
              f"{100 * (g['share_new_pop_in_flood'] or 0):.0f}% of the people added live in the flood zone. "
              f"People exposure ratio: {f(g['pop_exposure_ratio'])}.", "",
              f"### Top {n_top} by added people in the flood zone", "",
              "| # | City | Country | In flood zone 1990 | In flood zone 2020 | Added | Share 2020 | Ratio |",
              "|---|---|---|---|---|---|---|---|"]
        top = sorted(main_cities, key=lambda c: -(c["pop_end_in_flood"] - c["pop_start_in_flood"]))[:n_top]
        for i, c in enumerate(top, 1):
            L.append(f"| {i} | {c.get('name') or c['city_id']} | {c.get('country') or ''} | "
                     f"{M(c['pop_start_in_flood'])} | {M(c['pop_end_in_flood'])} | "
                     f"{M(c['pop_end_in_flood'] - c['pop_start_in_flood'])} | "
                     f"{f(100 * (c.get('share_pop_end_in_flood') or 0), 0)}% | {f(c.get('pop_exposure_ratio'))} |")
    return "\n".join(L) + "\n"


def sanity_checks(cities, every):
    """Plan section 6(c). `cities` is the main (≥2×) table, `every` all 300k+ cities."""
    checks = []
    n = len(cities)
    checks.append({"check": "City count close to 700", "pass": 500 <= n <= 900,
                   "detail": f"{n} cities"})
    bad = [c["name"] for c in cities if (c["new_built_km2"] or 0) > (c["land_km2"] or math.inf)]
    checks.append({"check": "No city with new built-up larger than its land area",
                   "pass": not bad, "detail": ", ".join(bad[:10]) or "none"})
    # Land + permanent water must add up to the whole city area (catches masking errors).
    bad = [c["name"] for c in cities if c.get("total_km2") and c.get("water_km2") is not None
           and abs(c["land_km2"] + c["water_km2"] - c["total_km2"]) > 0.01 * c["total_km2"]]
    if any(c.get("total_km2") for c in cities):
        checks.append({"check": "Land + water = city area (within 1%)", "pass": not bad,
                       "detail": ", ".join(bad[:10]) or "all cities"})
    shares = ["share_new_in_flood", "share_1990_in_flood", "share_land_in_flood",
              "share_pop_start_in_flood", "share_pop_end_in_flood"]
    bad = [c["name"] for c in cities for k in shares
           if c.get(k) is not None and not (0 <= c[k] <= 1)]
    checks.append({"check": "All shares between 0 and 1", "pass": not bad,
                   "detail": ", ".join(sorted(set(bad))[:10]) or "none"})
    # Dense cities that grow by filling in, not spreading out, can miss the 2× filter (the
    # Week-1 test: Dhaka 1.61×, Lagos 1.49×). They must still be in the 300k+ table.
    by_name = {(c["name"] or "").lower(): c for c in every}
    missing = [k for k in KNOWN_CASES if k.lower() not in by_name]
    notes = [f"{k} {by_name[k.lower()]['growth_ratio']:.2f}×" + ("" if by_name[k.lower()]["growth_ratio"] >= MIN_GROWTH else " (below 2×)")
             for k in KNOWN_CASES if k.lower() in by_name]
    checks.append({"check": "Dhaka, Lagos and Ho Chi Minh City appear (all 300k+ cities)", "pass": not missing,
                   "detail": ("missing: " + ", ".join(missing) + "; " if missing else "") + ", ".join(notes)})
    no_e = sum(1 for c in cities if c["exposure_ratio"] is None)
    checks.append({"check": "Cities without E are reported separately", "pass": True,
                   "detail": f"{no_e} cities had no flood-zone built-up at the start"})
    return checks


# ---------------------------------------------------------------- sample data

def coarse_region(lat, lon):
    """Rough world region for sample data only. Real runs take wld_rgn from LSIB."""
    if lon < -30:
        return "North America" if lat > 15 else "Latin America"
    if lon < 60 and lat < 35 and not (lon > 35 and lat > 12):
        return "Africa"
    if lon < 60 and lat >= 35:
        return "Europe"
    if lon < 60:
        return "Middle East"
    if lon < 92 and lat < 37:
        return "South Asia"
    if lat < 20 and lon < 150:
        return "Southeast Asia"
    if lon >= 110 and lat < -10:
        return "Oceania"
    return "East Asia"


def make_sample(places):
    rng = random.Random(SEED)
    pool = [p for p in places if p["pop"] >= 300_000 and -60 < p["lat"] < 78]
    must = [p for p in pool if p["name"] in KNOWN_CASES]
    rest = [p for p in pool if p["name"] not in KNOWN_CASES]
    rng.shuffle(rest)
    chosen = must + rest[:997]
    test_growth = {"Dhaka": 1.61, "Lagos": 1.49, "Ho Chi Minh City": 3.03}  # Week-1 test run
    cities = []
    for p in chosen:
        reg = coarse_region(p["lat"], p["lon"])
        b90 = math.exp(rng.gauss(math.log(40), 0.9)) * (p["pop"] / 2e6) ** 0.3
        growth = test_growth.get(p["name"]) or (2 + rng.expovariate(1 / 1.3) if rng.random() < 0.7
                                                 else rng.uniform(1.15, 1.99))
        new = b90 * (growth - 1) * rng.uniform(1.0, 1.15)
        land = (b90 * growth) * rng.uniform(1.8, 3.5)
        s_land = min(0.6, rng.betavariate(1.6, 9))
        s_old = min(0.9, max(0.0, s_land * math.exp(rng.gauss(-0.1, 0.5))))
        if rng.random() < 0.04:
            s_old = 0.0
        tilt = {"South Asia": 0.35, "Africa": 0.3, "Southeast Asia": 0.3, "East Asia": 0.15}.get(reg, 0)
        s_new = min(0.95, s_land * math.exp(rng.gauss(0.2 + tilt, 0.45)))
        c = {
            "city_id": f"uc_{p['lat']:.3f}_{p['lon']:.3f}", "name": p["name"],
            "country": p["country"], "world_region": reg, "region": None,
            "lat": p["lat"], "lon": p["lon"], "pop2020": round(p["pop"]),
            "built1990_km2": b90, "built2020_km2": b90 * growth, "growth_ratio": growth,
            "new_built_km2": new, "new_built_in_flood_km2": new * s_new,
            "built1990_in_flood_km2": b90 * s_old, "land_km2": land,
            "land_in_flood_km2": land * s_land, "share_new_in_flood": s_new,
            "share_1990_in_flood": s_old, "share_land_in_flood": s_land,
            "exposure_ratio": s_new / s_old if s_old > 0 else None,
            "selection_ratio": s_new / s_land if s_land > 0 else None,
        }
        cities.append(c)
    variants = {"main": cities}
    # Variants: perturb the main table so the robustness chart has something to show.
    fast = [c for c in cities if c["growth_ratio"] >= MIN_GROWTH]
    for key, shift in [("rp10", -0.12), ("rp500", 0.05), ("depth05", -0.06),
                       ("w2000", 0.04), ("w2025", 0.08)]:
        vs = []
        for c in fast:
            d = dict(c)
            f = math.exp(shift + rng.gauss(0, 0.1))
            d["new_built_in_flood_km2"] = c["new_built_in_flood_km2"] * f
            d["share_new_in_flood"] = min(1, c["share_new_in_flood"] * f)
            if c["exposure_ratio"] is not None:
                d["exposure_ratio"] = c["exposure_ratio"] * f
            vs.append(d)
        variants[key] = vs
    return variants


# ---------------------------------------------------------------- main

EPOCHS = list(range(1975, 2030, 5))


def attach_timeseries(cities, path):
    """Adds c["ts"] = {"built": [...], "flood": [...]} (km², one per GHSL epoch) from the
    time-series export, and returns the totals over the given cities."""
    if not path.exists():
        return None
    ts = {}
    with open(path, newline="", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            ts[r["city_id"]] = {"built": [round(to_num(r[f"built{y}_km2"]) or 0, 2) for y in EPOCHS],
                                "flood": [round(to_num(r[f"flood{y}_km2"]) or 0, 2) for y in EPOCHS]}
    for c in cities:
        if c["city_id"] in ts:
            c["ts"] = ts[c["city_id"]]
    return ts


def round_city(c):
    out = {}
    for k, v in c.items():
        out[k] = round(v, 4) if isinstance(v, float) else v
    return out


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sample", action="store_true", help="made-up numbers to preview the dashboard")
    args = ap.parse_args()

    places = load_places()

    if args.sample:
        variants = make_sample(places)
    else:
        variants = {}
        for path in sorted(OUT_DIR.glob("floodplain_cities_*.csv")):
            key = path.stem.replace("floodplain_cities_", "")
            variants[key] = read_cities(path)
        if "main" not in variants:
            sys.exit("No outputs/floodplain_cities_main.csv found. Export it from Earth Engine "
                     "(CFG.variant = 'main') or run with --sample to preview.")
        gn = load_geonames()
        for cs in variants.values():
            name_cities(cs, gn)

    # The main export holds every 300k+ city. The plan's 2× growth filter is applied here, so
    # the growth-filter checks (≥1.5×, all 300k+) need no extra Earth Engine runs.
    grows = lambda c, g: (c["growth_ratio"] or 0) >= g
    every = variants["main"]
    variants["main"] = [c for c in every if grows(c, MIN_GROWTH)]
    variants.setdefault("growth15", [dict(c) for c in every if grows(c, 1.5)])
    variants.setdefault("growth0", [dict(c) for c in every])
    main_fast = [c for c in every if grows(c, MIN_GROWTH)]
    for key in list(variants):
        if key in ("main", "growth15", "growth0"):
            continue
        if key.startswith("w"):
            # Time-window checks measure other years on the SAME cities: those that doubled
            # 1990–2020. (Few cities double in 2000–2020, none in 2020–2025.) Outlines can
            # differ by year, so cities are matched to a main-run city within 10 km.
            variants[key] = [c for c in variants[key] if any(
                abs(m["lat"] - c["lat"]) < 0.1 and abs(m["lon"] - c["lon"]) < 0.12
                and km(m["lat"], m["lon"], c["lat"], c["lon"]) <= 10 for m in main_fast)]
        else:
            variants[key] = [c for c in variants[key] if grows(c, MIN_GROWTH)]

    every.sort(key=lambda c: -(c["new_built_in_flood_km2"] or 0))
    main_cities = variants["main"]
    main_cities.sort(key=lambda c: -(c["new_built_in_flood_km2"] or 0))
    for i, c in enumerate(every, 1):
        c["rank_all"] = i
        c["e_reliable"] = e_reliable(c)
        c["e_capped"] = e_capped(c)
        c["fast"] = grows(c, MIN_GROWTH)
        c["rank"] = None
    for i, c in enumerate(main_cities, 1):
        c["rank"] = i

    # East Asia (mostly China) is about three quarters of the exposed area: check E without it.
    variants["no_china"] = [dict(c) for c in main_cities if c.get("country") != "China"]

    summary = global_metrics(main_cities)
    summary["e_ci_low"], summary["e_ci_high"] = bootstrap_e(main_cities)
    # The same interval under schemes that respect how cities cluster (see bootstrap_e).
    summary["e_ci"] = {s: dict(zip(("low", "high"), bootstrap_e(main_cities, scheme=s)))
                       for s in BOOTSTRAP_SCHEMES}
    summary["n_countries"] = len(group_by(main_cities, "country"))

    robustness = []
    for key, cs in variants.items():
        g = global_metrics(cs)
        lo, hi = bootstrap_e(cs, n=500) if key != "main" else (summary["e_ci_low"], summary["e_ci_high"])
        robustness.append({"variant": key, "label": VARIANT_LABELS.get(key, key),
                           "n_cities": g["n_cities"], "exposure_ratio": g["exposure_ratio"],
                           "ci_low": lo, "ci_high": hi})
    robustness.sort(key=lambda r: (r["variant"] != "main", list(VARIANT_LABELS).index(r["variant"])
                                   if r["variant"] in VARIANT_LABELS else 99))
    signs = {r["exposure_ratio"] > 1 for r in robustness if r["exposure_ratio"] is not None}
    summary["robust"] = len(signs) == 1

    checks = sanity_checks(main_cities, every)

    # Time-lapse: per-epoch built-up, and totals over the fast-growing cities.
    timeseries = None
    if args.sample:
        for c in every:   # made-up growth curves for the preview
            b90, b20 = c["built1990_km2"], c["built2020_km2"]
            f90, f20 = c["built1990_in_flood_km2"], c["built1990_in_flood_km2"] + c["new_built_in_flood_km2"]
            lerp = lambda a, b, y: max(0, a + (b - a) * (y - 1990) / 30)
            c["ts"] = {"built": [round(lerp(b90, b20, y), 2) for y in EPOCHS],
                       "flood": [round(lerp(f90, f20, y), 2) for y in EPOCHS]}
    else:
        attach_timeseries(every, OUT_DIR / "floodplain_timeseries_main.csv")
    with_ts = [c for c in main_cities if c.get("ts")]
    if with_ts:
        timeseries = {"epochs": EPOCHS, "projected_from": 2025, "n_cities": len(with_ts),
                      "built": [round(sum(c["ts"]["built"][i] for c in with_ts), 1) for i in range(len(EPOCHS))],
                      "flood": [round(sum(c["ts"]["flood"][i] for c in with_ts), 1) for i in range(len(EPOCHS))]}
    frames_meta = ROOT / "dashboard" / "timelapse" / "frames.json"
    frames = json.loads(frames_meta.read_text(encoding="utf-8")) if frames_meta.exists() and not args.sample else None

    data = {
        "meta": {"sample": args.sample, "generated": date.today().isoformat(),
                 "bootstrap_n": BOOTSTRAP_N, "min_growth": MIN_GROWTH, "min_base_km2": MIN_BASE_KM2,
                 "capped_share": CAPPED_SHARE,
                 "settings": read_summary(OUT_DIR / "floodplain_summary_main.csv")},
        "summary": summary,
        "summary_all": global_metrics(every),
        "checks": checks,
        "regions": by_region(main_cities),
        "sizes": by_size(main_cities),
        "robustness": robustness,
        "timeseries": timeseries,
        "frames": frames,
        "cities": [round_city(c) for c in every],   # all 300k+; "fast" marks the main table
    }
    DATA_JS.parent.mkdir(parents=True, exist_ok=True)
    DATA_JS.write_text("// Generated by analysis/build.py. Do not edit by hand.\n"
                       "window.FLOOD_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n",
                       encoding="utf-8")

    report = ["# Sanity report" + (" (SAMPLE DATA)" if args.sample else ""), "",
              "| Check | Result | Detail |", "|---|---|---|"]
    report += [f"| {c['check']} | {'PASS' if c['pass'] else 'FAIL'} | {c['detail']} |" for c in checks]
    report += ["", f"Global E = {summary['exposure_ratio']:.3f} "
               f"(95% CI {summary['e_ci_low']:.3f}–{summary['e_ci_high']:.3f}), "
               f"{summary['cities_exposure_gt_1']} of {summary['cities_with_e']} cities with E > 1, "
               f"{summary['new_built_in_flood_km2']:.0f} km² new built-up in the flood zone.",
               f"With at least {MIN_BASE_KM2:g} km² of flood-zone built-up in 1990 (reliable city E): "
               f"{summary['cities_reliable_gt_1']} of {summary['cities_reliable']} cities with E > 1.",
               f"{summary['cities_capped']} cities had at least {100 * CAPPED_SHARE:.0f}% of their 1990 "
               f"built-up in the flood zone, so their E is capped near 1.",
               f"Robust across variants: {'yes' if summary['robust'] else 'NO'}", "",
               f"95% interval for global E by bootstrap scheme ({BOOTSTRAP_N} resamples, "
               f"{summary['n_countries']} countries):", ""]
    report += [f"- {label}: {fmt_ci(summary['e_ci'][s])}" for s, label in BOOTSTRAP_SCHEMES.items()]
    if summary["pop_end_in_flood"] is not None:
        report.append(f"People in the flood zone: {summary['pop_start_in_flood'] / 1e6:.1f} M → "
                      f"{summary['pop_end_in_flood'] / 1e6:.1f} M; people exposure ratio "
                      f"{summary['pop_exposure_ratio']:.3f}.")
    else:
        report += ["", PEOPLE_PENDING]
    if not args.sample:
        (OUT_DIR / "results_tables.md").write_text(
            results_tables(main_cities, data["regions"], data["sizes"], summary=summary,
                           robustness=robustness), encoding="utf-8")
        (OUT_DIR / "sanity_report.md").write_text("\n".join(report) + "\n", encoding="utf-8")
    print("\n".join(report))
    print(f"\nWrote {DATA_JS}")


if __name__ == "__main__":
    main()
