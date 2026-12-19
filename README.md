# Building into the Floodplain

> Are the world's fastest-growing cities building into the 100-year flood zone?

A six-week, one-person study that answers this for about 700 cities, using only free satellite data
and Google Earth Engine (GEE). All the heavy computation runs in Earth Engine; only the small
result tables (and a public list of place names) are downloaded. The output is a city-by-city ranking that
anyone can rerun.

Full plan and methodology (PDF): **[docs/Floodplain_Plan_and_Methodology.pdf](docs/Floodplain_Plan_and_Methodology.pdf)**

Status: **19 December 2026. Weeks 1–4 done, week 5 mostly done:** test cities, global run (680 cities,
all sanity checks pass), 12 of 13 robustness runs incl. WRI Aqueduct (E above 1 in all), dashboard
with 1975–2025 time-lapse, Earth Engine App, report draft, top-20 / region / city-size tables
(`outputs/results_tables.md`). Visual audit pre-screened by Claude (27 pass, 0 fail, 3 unsure;
`outputs/visual_audit_prescreen_claude.csv`), awaiting the analyst's own marks. Still to do: wider
city-outline run (`cluster`, queued; Earth Engine quota is in restricted mode), re-run the main
export so it includes **people in the flood zone** (the code is ready, but no export has these
columns yet), confirm the audit, 3 city maps, publish.

**Who it is for:** city planners, journalists and residents. Anyone can open the dashboard, find
their city, and see whether it is building into its river flood zone.

---

## Contents

1. [The question](#1-the-question)
2. [What is new](#2-what-is-new)
3. [Data inputs](#3-data-inputs)
4. [Methodology pipeline](#4-methodology-pipeline)
5. [Metrics](#5-metrics)
6. [Robustness and validation](#6-robustness-and-validation)
7. [Outputs](#7-outputs)
8. [Implementation plan (6 weeks)](#8-implementation-plan-6-weeks)
9. [Limitations and risks](#9-limitations-and-risks)
10. [Success criteria](#10-success-criteria)
11. [Possible extensions](#11-possible-extensions)
12. [Repository layout](#12-repository-layout)
13. [How to run](#13-how-to-run)
14. [Public dashboard](#14-public-dashboard)
15. [References](#references)

---

## 1. The question

**Main question.** The results must answer this sentence:

> For cities that at least **doubled their built-up area** between 1990 and 2020, how much of the
> new growth landed in the **mapped 100-year river flood zone**, and is that more or less than before?

It splits into three questions, each answered by one number:

| # | Question | Meaning | Answered by |
|---|---|---|---|
| 1 | **How much?** | Area of new buildings, in km², inside the flood zone, per city and in total | New built-up in flood zone |
| 2 | **Faster than before?** | Is new growth more flood-exposed than the 1990 city was? Above 1 means yes | Exposure ratio **E** |
| 3 | **By choice or by geography?** | Is growth drawn to the flood zone, or does the city just have a lot of floodplain? | Selection ratio **S** |

## 2. What is new

The broad finding is already published. This study does not claim to discover it. It adds a
city-level, open and up-to-date version.

| Study | Data | Reported at | What it leaves open |
|---|---|---|---|
| Rentschler et al. 2023, *Nature* | WSF-Evolution settlements, Fathom flood maps | Country, 1985–2015 | Flood data is commercial; no city ranking; stops in 2015 |
| Tellman et al. 2021, *Nature* | Floods observed by MODIS | Flood events, 2000–2018 | Past floods only, not mapped hazard; people, not buildings |
| Andreadis et al. 2022, *ERL* | Impervious surface, global floodplain map | Global grid | No per-city view or baseline comparison |

**Contribution:** an open, rerunnable, city-level ranking with two baselines.

- **City level.** About 700 cities, each with its own row, map and rank. Planners act on cities, not countries.
- **Fully open.** Free data and one script. Anyone can check the numbers or rerun them with a different flood map.
- **Up to date.** GHSL now runs to 2025, so we can see whether the trend has continued past 2015.

## 3. Data inputs

All inputs are in the public Earth Engine catalogue. Nothing is uploaded. City names are added
afterwards from GeoNames (see `name` below), the only file downloaded outside Earth Engine.

| Dataset | Earth Engine ID | Resolution | Used for |
|---|---|---|---|
| GHS-BUILT-S R2023A | `JRC/GHSL/P2023A/GHS_BUILT_S` | 100 m | Built-up m² per cell, 1990 and 2020 (2025 as extension) |
| GHS-POP R2023A | `JRC/GHSL/P2023A/GHS_POP` | 100 m | 2020 population, for the 300k filter |
| GHS-SMOD R2023A | `JRC/GHSL/P2023A/GHS_SMOD_V2-0` | 1 km | City outlines: class 30 "urban centre", same rule as GHS-UCDB |
| GloFAS flood hazard v2.1 | `JRC/CEMS_GLOFAS/FloodHazard/v2_1` | ~90 m | River flood extent, 100-year return period (RP100). The plan's v1 is deprecated by Google; it gives near-identical results (E within 0.001 on the test cities) and is kept as a check |
| JRC Global Surface Water 1.4 | `JRC/GSW1_4/GlobalSurfaceWater` | 30 m | Permanent water (≥ 90% occurrence), left out of the land baseline for S |
| USDOS LSIB | `USDOS/LSIB_SIMPLE/2017` | Vector | Country and world region |
| FAO GAUL 2025 level 1 | `FAO/GAUL/2025/level1` | Vector | Province or state names (the 2015 edition is deprecated) |

> A **100-year flood** has a 1% chance of happening in any given year. Over a 30-year mortgage,
> that is about a 26% chance of being flooded at least once.

## 4. Methodology pipeline

Steps 1 to 5 run in a single Earth Engine pass. Step 6 runs on the small output table.

| Step | What happens | Result |
|---|---|---|
| 1. Outline the cities | Turn 2020 urban-centre cells (SMOD class 30) into polygons. Cells that share a side join into one city | ~10,000 urban centres |
| 2. Measure growth | For every 100 m cell, new built-up = 2020 built-up minus 1990 built-up, gains only | New built-up layer |
| 3. Mark the flood zone | A cell is in the flood zone if RP100 depth > 0 | Flood mask F (0/1) |
| 4. Add up per city | Sum eight layers per polygon on the native 100 m GHSL grid: built-up, growth, land and people, in and out of the flood zone | One row per city |
| 5. Compute the metrics | Shares of new growth, old city and land in the flood zone; then E and S | E and S |
| 6. Filter and rank | Keep cities with 300k+ people in 2020 and built-up growth ≥ 2×. Rank by new km² in the flood zone | ~700 cities, ranked |

**Why each choice was made**

| Choice | Reason |
|---|---|
| 2020 city outline for both years | Growth is counted inside the 2020 extent, as GHS-UCDB does. A different outline each year would mix growth with boundary changes |
| Gross gains, not net change | Cells that lost buildings (demolition, data noise) would cancel and hide new construction elsewhere |
| Sum on the GHSL grid | Built-up and population are counts per cell; summing on their native 100 m Mollweide grid avoids resampling errors |
| Any depth counts as flooded | Matches the usual "in the 100-year flood zone" meaning. A 0.5 m cut-off is tested in section 6 |

## 5. Metrics

For a city, sum over its 100 m cells *p*. B90 and B20 are built-up m² in each year,
N = max(B20 − B90, 0) is new built-up, A is cell **land** area (permanent rivers and lakes left
out, since nobody can build on them), and F is 1 inside the flood zone.

```
s_new  = Σ N_p·F_p   / Σ N_p        share of new growth in the flood zone
s_old  = Σ B90_p·F_p / Σ B90_p      share of the 1990 city in the flood zone
s_land = Σ A_p·F_p   / Σ A_p        share of city land in the flood zone

Exposure ratio   E = s_new / s_old
Selection ratio  S = s_new / s_land
```

- **E > 1**: the city is moving into the flood zone faster than its old footprint sat in it.
- **S > 1**: new building is drawn to flood-prone land more than random placement within the city would give.
- Cities with s_old = 0 get no E and are reported separately.
- **E has a ceiling.** Since s_new ≤ 1, E can never exceed 1 / s_old. A delta city with 95% of its
  1990 footprint in the flood zone can reach at most E ≈ 1.05, even if every new building goes onto
  flood-prone land. Cities with s_old ≥ 90% are flagged **capped** (`e_capped`) and labelled
  "almost all in the flood zone already", not "no change". Global E is unaffected (summed areas).
- **Small base.** Cities with under 1 km² of 1990 built-up in the flood zone keep their E but are
  flagged as not reliable (`e_reliable`); the ratio swings wildly on a tiny base.

**Worked example (made-up numbers)**

| Quantity | Total | In flood zone | Share |
|---|---|---|---|
| Built-up 1990 | 40 km² | 4 km² | s_old = 10% |
| New built-up | 50 km² | 9 km² | s_new = 18% |
| City land | 300 km² | 36 km² | s_land = 12% |

Built-up grew from 40 to 90 km² (2.25×), so the city passes the filter.
E = 18 / 10 = **1.8**, S = 18 / 12 = **1.5**. New growth is 1.8× as flood-exposed as the old city,
and 1.5× as likely to be in the flood zone as random placement would give.

**Main results chart:** a scatter with s_old on the x-axis and s_new on the y-axis, one dot per
city. Dots above the diagonal have E > 1.

**Global summary.** The global E is computed from summed areas across all cities, not by averaging
city ratios, so large cities count in proportion to their size. A second headline is the number of
cities with E > 1. A 95% interval for the global E comes from 2,000 bootstrap resamples of the city table.

Planned headline:

> "**X of N** fast-growing cities built into the 100-year flood zone faster than their old
> footprint, adding **Y km²** of exposed buildings since 1990."

## 6. Robustness and validation

**(a) Robustness checks.** Each reruns the same script with one setting changed. The finding is
robust only if the global E stays on the same side of 1 in every check.

| Check | Variants | What it rules out |
|---|---|---|
| Return period | RP10, **RP100 (main)**, RP500 | Result depends on one flood severity |
| Flood map | **GloFAS (main)**, WRI Aqueduct Floods | Artefact of one hazard model |
| Depth cut-off | **> 0 m (main)**, > 0.5 m | Driven by shallow fringe flooding |
| Time window | **1990–2020 (main)**, 2000–2020, 2020–2025 | Trend has stopped or reversed |
| City outlines | **SMOD 2020 (main)**, GHS-UCDB polygons | Depends on how cities are drawn |
| Growth filter | **≥ 2× (main)**, ≥ 1.5×, all 300k+ cities | Only holds for the chosen sample |

**(b) Visual audit.** Draw 30 cities at random, stratified by region. Compare the new-built-up and
flood layers with Sentinel-2 imagery in the GEE map and record whether the growth really sits on
low-lying river land. Report the pass share. Below 80% triggers a review of the flood mask.

**(c) Sanity checks on the output table:**
- City count close to 700
- No city with new built-up larger than its land area
- All shares between 0 and 1
- Dhaka, Lagos and Ho Chi Minh City appear in the 300k+ table (known cases). See the Week 1
  findings below: Dhaka and Lagos grow by filling in, so they miss the 2× filter

## Results (first global run, Dec 2026)

> **421 of 590 fast-growing cities built into the 100-year flood zone faster than
> their old footprint, adding 4,160 km² of exposed buildings since 1990.**
> This is a lower bound: river floods only.

| Measure | Value |
|---|---|
| Fast-growing cities (300k+ people, built-up ≥ 2×) | 680 (of 1,813 cities with 300k+) |
| New built-up 1990–2020 inside the RP100 flood zone | 4,160 km² (33% of all new built-up) |
| Global exposure ratio E | **1.45** (95% bootstrap interval 1.33–1.61; 1.14–1.51 resampling whole countries) |
| Global selection ratio S | 0.99 |
| Cities with E > 1 | 421 of 590 with a defined E (90 had no 1990 flood-zone built-up) |
| …with a reliable E (≥ 1 km² base) | 148 of 195 (76%) |
| …with a reliable E and room to move (not capped) | 130 of 163 (80%) |
| Capped cities (≥ 90% of the 1990 city in the flood zone) | 32, holding 15% of the exposed new built-up |
| Without China (422 cities) | E = 1.29 (95% interval 1.17–1.51) |
| Sanity checks (6c) | all pass (`outputs/sanity_report.md`) |

**Reading.** New growth is about 1.4× as flood-exposed as the 1990 cities were (E), but it lands in
the flood zone about as often as the cities' land would give at random (S ≈ 1). Cities are not
seeking out flood land; they are spreading across floodplains they already sit on.

**How sure is the global E?** The plain bootstrap treats the 680 cities as independent. They are
not: cities in one country share rivers, data quirks and planning rules, and China holds 74% of the
exposed new built-up. So the interval is also computed by resampling within world regions and by
resampling whole countries (67 clusters), and the main run is repeated without China:

| Check | Global E | 95% interval |
|---|---|---|
| Cities resampled (plan) | 1.45 | 1.33–1.61 |
| Stratified by world region | 1.45 | 1.33–1.59 |
| Whole countries resampled | 1.45 | 1.14–1.51 |
| Without China | 1.29 | 1.17–1.51 |

The direction holds every way, but the country-level interval is the honest one to quote next to
the headline: about +14% to +51%, not +33% to +61%.

**Robustness (plan 6a).** E stays above 1, with its whole interval above 1, in every check:

| Check | Cities | Global E | 95% interval |
|---|---|---|---|
| Main run (RP100, GloFAS v2.1, >0 m, 1990–2020, SMOD, ≥2×) | 680 | 1.45 | 1.33–1.61 |
| Flood map: GloFAS v1 | 680 | 1.44 | 1.33–1.61 |
| Flood map: WRI Aqueduct river (~1 km) | 680 | 1.28 | 1.11–1.44 |
| Flood map: GloFAS river + Aqueduct coastal | 680 | 1.44 | 1.33–1.59 |
| Flood map: Aqueduct river + coastal | 680 | 1.28 | 1.14–1.42 |
| Return period RP10 | 680 | 1.79 | 1.66–1.95 |
| Return period RP500 | 680 | 1.35 | 1.25–1.47 |
| Depth cut-off > 0.5 m | 680 | 1.55 | 1.41–1.72 |
| Time window 2000–2020 (same cities) | 682 | 1.37 | 1.25–1.53 |
| Time window 2020–2025 (same cities; 2025 built-up is GHSL's projection) | 667 | 1.28 | 1.19–1.43 |
| Growth filter ≥ 1.5× | 1217 | 1.68 | 1.54–1.83 |
| All 300k+ cities (no growth filter) | 1813 | 1.73 | 1.54–1.95 |
| Main run without China | 422 | 1.29 | 1.17–1.51 |

Time-window checks keep the same cities (those that doubled 1990–2020). The Aqueduct maps are read
straight from the Earth Engine catalogue (`WRI/Aqueduct_Flood_Hazard_Maps/V2`, historical baseline,
coastal without subsidence), so no upload is needed. Aqueduct's coarser (~1 km) river map puts less
of the new growth in the flood zone (19% vs 33%) and gives a lower E, but its interval stays above 1.
Adding coastal flooding to GloFAS barely moves E (1.44), so the result is not driven by missing
delta floods. City-outline check: see `cluster` below.

**Top 10 by new built-up in the flood zone**

| # | City | Country | km² | E | S |
|---|---|---|---|---|---|
| 1 | Shanghai | China | 414 | 1.18 | 1.04 |
| 2 | Bangkok | Thailand | 311 | 1.30 | 1.05 |
| 3 | Suzhou | China | 296 | 1.11 | 1.03 |
| 4 | Hangzhou | China | 205 | 1.80 | 1.10 |
| 5 | Shantou | China | 120 | 1.19 | 1.02 |
| 6 | Changzhou | China | 101 | 1.04 | 1.01 |
| 7 | Nantong | China | 91 | 1.01 | 1.00 |
| 8 | Ho Chi Minh City | Vietnam | 84 | 1.43 | 0.83 |
| 9 | Hanoi | Vietnam | 80 | 1.60 | 0.96 |
| 10 | Tianjin | China | 73 | 1.66 | 1.14 |

**By region** (E from summed areas)

| Region | Cities | km² in flood zone | E |
|---|---|---|---|
| East Asia | 261 | 3091 | 1.42 |
| Southeast Asia | 26 | 652 | 1.29 |
| South Asia | 210 | 220 | 1.26 |
| Southwest Asia | 48 | 81 | 1.04 |
| Africa | 84 | 67 | 1.02 |
| North America | 18 | 28 | 1.03 |
| South America | 25 | 11 | 0.74 |
| Central Asia | 2 | 7 | 3.23 |
| Europe | 3 | 3 | 0.97 |
| Australia | 1 | 1 | 0.46 |
| Caribbean | 2 | 0 | 1.60 |

**Caveats specific to these results.** China alone is 74% of the exposed new built-up, partly
because its cities most often doubled their footprint; without it E falls from 1.45 to 1.29 but
stays above 1. 32 delta cities (Changzhou, Nantong, Yancheng, Changshu, Cần Thơ and others in
China, Vietnam, Bangladesh, Nigeria, Pakistan, Iraq and Angola) had 90% or more of their 1990 city
in the mapped flood zone, so their E is capped near 1 by construction. They are flagged, not read
as "no change"; leaving them out, 80% of cities with a reliable E still moved further in. The map
ignores dykes and levees. GHSL's 2025 built-up is a projection, so the
2020–2025 check is indicative only.

## Week 1 test run (Dec 2026)

Three cities, run first in the Code Editor and then from Python (`gee/floodplain.py --test`).
Final numbers, flood map v2.1, permanent water left out of land (`outputs/test_3cities_final_v21.csv`):

| City | Pop 2020 | Built-up 1990 → 2020 | Growth | s_old → s_new | s_land | E | S |
|---|---|---|---|---|---|---|---|
| Dhaka | 25.5 M | 165 → 265 km² | 1.61× | 50.0% → 53.2% | 68.7% | 1.06 | 0.78 |
| Lagos | 11.7 M | 273 → 407 km² | 1.49× | 13.9% → 15.0% | 19.5% | 1.08 | 0.77 |
| Ho Chi Minh City | 12.8 M | 112 → 341 km² | 3.03× | 25.8% → 37.0% | 44.8% | 1.43 | 0.83 |

All three build into the flood zone faster than their 1990 footprint sat in it (E > 1). S is
below 1: new building is not drawn to flood-prone land beyond what the city's land offers. Land +
water equals city area exactly for every city.

What the test runs changed:

1. **Growth filter.** Dhaka and Lagos grow mostly by filling in and building upward, so their
   built-up footprint did not double. The headline numbers keep the plan's 2× rule. The global
   export holds **every 300k+ city** with a `passes_filter` flag; the dashboard has a "fast-growing
   only" switch, so Dhaka and Lagos stay visible. The ≥1.5× and all-300k checks come from the same
   export, with no extra runs.
2. **Permanent water.** Rivers and lakes are left out of the land baseline for S (JRC Global Surface
   Water). That layer's mask is fractional, which the sum counted as part-cells and lost land
   (runs 2 and 3: Dhaka land + water fell 466–620 km² short of its area). The water flag is now
   painted on a fully unmasked image and averaged from 30 m into each 100 m cell; a `total_km2`
   column and a sanity check guard it. The flood layer was checked the same way and is clean, so
   E was never affected.
3. **Datasets.** GloFAS v1 and GAUL 2015 are deprecated by Google; the main run uses GloFAS v2.1
   and GAUL 2025, so the study stays rerunnable.

## 7. Outputs

| # | Deliverable | Description |
|---|---|---|
| 1 | **City table (CSV)** | One row per city: location, population, built-up in both years, growth, three shares, both ratios. ~700 rows, < 1 MB |
| 2 | **Global summary** | Headline numbers, bootstrap interval and robustness table on one page |
| 3 | **Interactive map** | An Earth Engine App. Click a city to see its new growth over the flood zone, with its numbers |
| 4 | **Short report and open code** | A 6 to 8 page write-up, with the script published so anyone can rerun or change it |

**City CSV columns**

| Column | Meaning |
|---|---|
| `city_id` | Stable id from the centre point (`uc_<lat>_<lon>`), for joining variants |
| `name` | City name. Test mode: from `CFG.testCities`. Global run: added by `analysis/build.py` from GeoNames cities15000 (CC BY 4.0) |
| `country`, `world_region` | From USDOS LSIB, at the city's centre point |
| `region` | Province or state, from FAO GAUL level 1 |
| `lat`, `lon` | Centre point of the city outline |
| `pop2020` | People living in the city in 2020 |
| `built1990_km2`, `built2020_km2` | Built-up area in each year |
| `growth_ratio` | built2020 / built1990; 2 or more to be included |
| `new_built_km2` | Gross new built-up, 1990 to 2020 |
| `new_built_in_flood_km2` | The part of it inside the RP100 flood zone |
| `built1990_in_flood_km2` | 1990 built-up inside the flood zone (for the global E) |
| `land_km2`, `land_in_flood_km2` | City land area excluding permanent water, total and in the flood zone (for S) |
| `water_km2` | Permanent water inside the city outline (left out of land) |
| `share_new_in_flood` | s_new |
| `share_1990_in_flood` | s_old |
| `share_land_in_flood` | s_land |
| `exposure_ratio` | E; empty when the 1990 city had no flood-zone built-up |
| `selection_ratio` | S = s_new / s_land; empty when the city has no flood-zone land |
| `passes_filter` | 1 if pop ≥ 300k and growth ≥ 2×. The global export holds every 300k+ city; this marks the main table |
| `pop_start`, `pop_end` | People in the city outline in the start and end year (GHS-POP) |
| `pop_start_in_flood`, `pop_end_in_flood` | The part of them living in the flood zone |
| `share_pop_start_in_flood`, `share_pop_end_in_flood` | Those as shares |
| `pop_exposure_ratio` | share_pop_end / share_pop_start: above 1 means a larger share of the city's people now lives in the flood zone |

In a time-window variant, "1990" in a column name means `CFG.yearStart` and "2020" means `CFG.yearEnd`.

## 8. Implementation plan (6 weeks)

One analyst, about 8 to 10 hours a week. Compute is the free non-commercial Earth Engine tier,
which needs a registered Google Cloud project. The global export should take minutes to a few hours.

| Week | Tasks | Deliverable and done-when |
|---|---|---|
| W1 | Register Earth Engine project. Run the script on Dhaka, Lagos and Ho Chi Minh City only. Check layers on the map | Three-city table that looks right on the map |
| W2 | Run the global export. Apply sanity checks 6(c). Fix failing cities | **Milestone:** full city CSV, ~700 rows, all checks pass |
| W3 | Rerun each variant in 6(a). Collect global E per variant | Robustness table; headline sign stable |
| W4 | Visual audit of 30 cities. Bootstrap interval for global E | Audit sheet with pass rate ≥ 80% |
| W5 | Rank cities. Break down by region and city size. Scatter chart and maps | Top-20 table, regional chart, 3 city maps |
| W6 | Write report. Publish CSV, script and Earth Engine App | **Milestone:** public release |

## 9. Limitations and risks

| Issue | Effect on results | How it is handled |
|---|---|---|
| GloFAS covers river floods only, on larger rivers | Coastal and rain-driven flooding missed, so exposure is **under-counted** | Report results as a lower bound; Aqueduct coastal as an extension |
| Flood maps ignore local defences such as levees | Some protected areas counted as exposed | State it plainly; the 0.5 m depth check reduces the effect |
| GHSL built-up is modelled from satellite data | Errors in single cells, especially 1990 | Sums over whole cities; visual audit of 30 cities |
| Hazard map is from today, not 1990 | Rivers and channels may have moved | Accepted: the question is about today's risk |
| SMOD outlines differ slightly from GHS-UCDB | City count may differ from 700 | Check against UCDB polygons (section 6) |
| Earth Engine export runs out of memory | Delays week 2 | Raise `tileScale`, or split the world into regions |
| One country dominates (China: 74% of exposed new built-up) | Global E and its interval lean on Chinese delta cities | Report E without China; country filter and per-region rankings on the dashboard |
| Cities in one country are not independent | The plain bootstrap interval is too narrow | Also report the interval from resampling whole countries (1.14–1.51) |
| E has a ceiling of 1 / s_old | Delta cities almost fully in the flood zone show E ≈ 1, which reads as "no change" | Flag cities with s_old ≥ 90% as capped and label them separately |

## 10. Success criteria

- [ ] Global E is reported with a 95% interval, and its direction holds in every robustness check
- [ ] The interval allows for cities in one country being alike (country resampling), and E is shown without China
- [ ] Every city in the table has all metrics, or a stated reason why one is missing
- [ ] At least 80% of the 30 audited cities pass the visual check
- [ ] Someone else can rerun the script from the published code and get the same table
- [ ] The report states the lower-bound caveat on its first page

## 11. Possible extensions

- **People, not just buildings.** Code ready Dec 2026, numbers pending: the scripts count people in
  the flood zone at the start and end year (GHS-POP), and `build.py` writes a people section and a
  dashboard tile when those columns exist. **None of the current exports has them yet**; re-run the
  main export (`python gee/floodplain.py --export`) to fill them. Until then the reports say so. This
  is the exposure measure used in disaster risk reduction (Sendai Framework, Priority 1: understanding risk).
- **Coastal flooding.** Add Aqueduct coastal flood maps to cover delta cities properly.
- **Policy link.** Compare cities with and without published flood-zone building rules.

## 12. Repository layout

```
floodplain/
├── README.md
├── requirements.txt          earthengine-api (only for the Earth Engine scripts)
├── .github/workflows/        CI: unit tests + rebuild check on every push and pull request
├── docs/
│   ├── Floodplain_Plan_and_Methodology.pdf   Plan and methodology (Dec 2026)
│   └── report.md             Report draft
├── gee/
│   ├── floodplain_gee.js     Steps 1–5 + exports for the Code Editor. Test mode and global mode
│   ├── floodplain.py         The same analysis from Python (test, export, status, fetch)
│   ├── app.js                Earth Engine App (deliverable 3)
│   └── upload_cities.py      City table → Earth Engine asset for the app
├── analysis/
│   ├── build.py              Step 6 onward: names, sanity checks, bootstrap CIs, regions,
│   │                         robustness table → dashboard data. Standard library only
│   ├── frames.py             Time-lapse images for the dashboard
│   └── audit.py              30-city visual audit page
├── tests/                    Unit tests (no Earth Engine login or package needed)
├── outputs/                  Earth Engine CSVs (floodplain_cities_<variant>.csv) and generated
│   │                         tables (sanity_report.md, results_tables.md)
│   └── archive/              Early test runs kept for the record (incl. the water-mask bug runs)
└── dashboard/                Public dashboard: static site, no server
    ├── index.html, app.js, style.css
    ├── data/data.js          Generated by build.py from the real results
    ├── timelapse/            Generated by frames.py
    └── audit/                Generated by audit.py
```

## 13. How to run

### Unit tests

    python -m unittest discover -s tests -v

No Earth Engine login or package needed (the `ee` module is stubbed when it is not installed).
CI runs them on every push and pull request. They check the metrics in `analysis/build.py`, the CSV reader, and
that `floodplain.py` and `floodplain_gee.js` export the same columns.

### Running from Python (recommended)

`gee/floodplain.py` runs exactly the same analysis through the Earth Engine Python API. One-time
setup: `pip install -r requirements.txt`, then `earthengine authenticate`.

```bash
python gee/floodplain.py --test                       # 3 test cities, prints and saves a table
python gee/floodplain.py --export                     # global run → Google Drive (floodplain/)
python gee/floodplain.py --export --variant rp500 --return-period 500
python gee/floodplain.py --status                     # Earth Engine task list
python gee/floodplain.py --fetch                      # download finished CSVs into outputs/
python analysis/build.py                              # checks, interval, dashboard data
```

Options: `--year-start`, `--year-end`, `--min-depth`, `--flood-version` (`v2_1`, `v1`, `aq_river`,
`v2_1_coast`, `aq_both`), `--outline` (`centre`, `cluster`), `--perm-water`, `--min-growth`,
`--min-pop`, `--ucdb-asset`, `--tile-scale`, `--project`.

### Week 1: test cities (Code Editor)

1. Register a **non-commercial Earth Engine** Google Cloud project at code.earthengine.google.com.
2. Open the Code Editor, paste `gee/floodplain_gee.js`. Leave `testMode: true`. Press **Run**.
3. The Console shows a table for Dhaka, Lagos and Ho Chi Minh City, with buttons to jump to each.
   The map shows the flood zone, new built-up, new built-up inside the flood zone and the city outlines.
   Check that the outlines and layers look right. `passes_filter = 1` means the city would be in the global table.

### Week 2+: global run and variants

1. Set `testMode: false`, `variant: 'main'`. Run, then click **Run** on both tasks in the Tasks tab.
2. Download the CSVs from the `floodplain` Drive folder into `outputs/`.
3. For each robustness check (plan 6a), change one setting, give it a `variant` label, and run again:

   | Check | Setting | `variant` |
   |---|---|---|
   | RP10 / RP500 | `returnPeriod: 10` / `500` | `rp10` / `rp500` |
   | Depth > 0.5 m | `minDepth: 0.5` | `depth05` |
   | 2000–2020 / 2020–2025 | `yearStart: 2000` / `yearStart: 2020, yearEnd: 2025` | `w2000` / `w2025` |
   | Wider city outlines (incl. suburbs) | `outline: 'cluster'` | `cluster` |
   | GHS-UCDB outlines (optional) | `ucdbAsset: '<your asset>'` | `ucdb` |
   | Growth ≥ 1.5× / all 300k+ | no rerun: the main export holds every 300k+ city and `build.py` filters it | (automatic) |
   | Aqueduct river / GloFAS + coastal / Aqueduct both | `floodVersion: 'aq_river'` / `'v2_1_coast'` / `'aq_both'` | `aq_river` / `coast` / `aq_both` |

   Other settings: `minPop2020` (300000), `driveFolder`, `tileScale` (raise to 8 or 16 if out of memory).

### Analysis and dashboard data

```bash
python analysis/build.py            # real results from outputs/*.csv
python analysis/build.py --sample   # made-up numbers, to preview the dashboard
```

This names the cities, runs the sanity checks in 6(c), computes the global E with 2,000-sample
bootstrap 95% intervals (cities resampled; stratified by world region; whole countries resampled,
since cities in one country are not independent), adds a without-China check, sums by region, builds the robustness table from every variant CSV in
`outputs/`, writes `dashboard/data/data.js`, and writes `outputs/sanity_report.md`.
No packages needed. The first run downloads GeoNames cities15000 and Natural Earth places (used
for `--sample`) into `analysis/cache/`.

### Time-lapse and visual audit

```bash
python gee/floodplain.py --timeseries     # built-up per epoch 1975–2025, per city → Drive
python gee/floodplain.py --fetch          # then python analysis/build.py
python analysis/frames.py                 # time-lapse images → dashboard/timelapse/
python analysis/audit.py                  # 30-city visual audit → dashboard/audit/
```

The visual audit page is `dashboard/audit/index.html`: Sentinel-2 imagery beside the flood and
new built-up layers for 30 cities drawn at random by region (seed 42). Mark each Pass, Fail or
Unsure; the page tracks the pass rate against the plan's 80% target and downloads the sheet as CSV.

### Earth Engine App (deliverable 3)

`gee/app.js` shows the real 100 m layers: the flood zone and built-up area for any year 1975–2025
(slider and play), every city coloured by E, click or search a city for its numbers and its
1975–2025 chart, and the top 10. It reads the city table from an Earth Engine asset:

```bash
python gee/upload_cities.py        # after analysis/build.py; writes projects/<project>/assets/floodplain_cities
```

To publish: paste `gee/app.js` into the Code Editor, **Run** to preview, then **Apps → New App**.
Then set `EE_APP_URL` in `dashboard/app.js` so each city panel links into the app.

### Report

Draft: [docs/report.md](docs/report.md). The visual audit result is still to be added.

### Viewing the dashboard

Open `dashboard/index.html` in a browser, or serve the folder:

```bash
cd dashboard && python -m http.server 8000   # then open http://localhost:8000
```

## 14. Public dashboard

![Dashboard preview, sample data](docs/dashboard-preview.png)

*Dashboard with the first global run (December 2026).*

No backend or database is needed. The heavy work is done once in Earth Engine. The result is a
CSV under 1 MB, which the dashboard loads as a static file, so it can be hosted for free.

**What people can do with it**

| Part | What it shows |
|---|---|
| Headline + tiles | The planned headline sentence filled in, cities analysed, km² built in the flood zone, global E with its 95% interval, global S, share of cities with E > 1 |
| Fast-growing switch | On: the plan's ≥2× cities (headline numbers). Off: every 300k+ city, slower growers dashed, with a note why they are not in the headline |
| How sure are we? | The global E in plain words with its interval, the interval from resampling whole countries, E without China, the other checks, and the capped-city count |
| World map | Every city as a circle: size = new km² in the flood zone, colour = E (blue growing away, red growing into it, purple almost all in the flood zone already). GloFAS 100-year flood zone and JRC surface water as map layers; satellite toggle. Region and country filters, city search. Side panel: the top city in each region, or the top cities in the chosen region or country |
| City panel | Plain-language verdict for the city, share-in-flood-zone bars (1990 city vs new growth vs all land), population, growth, E, S, link to satellite view |
| Scatter (s_old vs s_new) | The plan's main results chart. Above the diagonal = E > 1. Hover and click |
| Regions | km² in the flood zone and regional E. Click a bar to filter everything |
| Robustness | Global E and its interval for every variant against the E = 1 line |
| Ranking table | Rank by km² in the flood zone, share of new building in it, or flood-risk trend (unreliable and capped cities last). Sortable, filterable, CSV download |
| **Time-lapse 1975 → 2025** | Play button and year slider. Global chart of km² built inside the flood zone (680 cities, 1,054 km² in 1975 → 5,928 km² in 2020; 20% → 29% of all built-up), and a city viewer with one image per 5-year epoch for the top 24 cities plus Dhaka and Lagos (red = built inside the flood zone, orange = outside). 2025 is GHSL's projection |
| City trend | Every city panel has a 1975–2025 sparkline of its flood-zone built-up, and a "Watch the time-lapse" button when frames exist |
| Data and checks | Sources, sanity check results, lower-bound caveat on top of the page |

**Hosting.** The dashboard is static files. GitHub Pages needs a public repo (or a paid plan for a
private one). Netlify or Cloudflare Pages can publish from this private repo for free. Publish only
real results; the page shows a banner while it runs on sample data.

**Works with the Earth Engine App.** The plan's deliverable 3 (the Earth Engine App) shows the
actual 100 m flood and growth layers. Once it is published, set `EE_APP_URL` at the top of
`dashboard/app.js` and each city panel links to it.

## References

1. Rentschler, J. et al. (2023). Global evidence of rapid urban growth in flood zones since 1985. *Nature* 622, 87–92.
2. Tellman, B. et al. (2021). Satellite imaging reveals increased proportion of population exposed to floods. *Nature* 596, 80–86.
3. Andreadis, K. M. et al. (2022). Urbanizing the floodplain: global changes of imperviousness in flood-prone areas. *Environmental Research Letters* 17, 104024.
4. Pesaresi, M. and Politis, P. (2023). GHS-BUILT-S R2023A. European Commission, Joint Research Centre.
5. Baugh, C. et al. (2024). Global river flood hazard maps, GloFAS. European Commission, Joint Research Centre.
