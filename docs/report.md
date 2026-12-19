# Building into the Floodplain

**How the world's fastest-growing cities expanded into the 100-year river flood zone, 1990–2020**

Draft report · December 2026 · Open data and code: this repository

> **Read this first: these numbers are a lower bound.** The flood map used here (JRC GloFAS)
> covers river floods on larger rivers only. Coastal storm surge and rain-driven (pluvial)
> flooding are not counted, so the true exposure of these cities is higher. The map also ignores
> local defences such as dykes and levees, so some protected land is counted as exposed.

---

## Summary

We measured where new buildings went in 680 cities that had at least 300,000 people in 2020 and
at least doubled their built-up area between 1990 and 2020. Everything was computed from free
satellite data in Google Earth Engine, and the code reruns end to end.

- **4,160 km² of new buildings were put up inside the mapped 100-year river flood zone** in these
  cities between 1990 and 2020, a third (33%) of all their new built-up area.
- **New growth was 1.45 times as flood-exposed as the 1990 cities were** (global exposure ratio
  E = 1.45, 95% bootstrap interval 1.33–1.61). 22.9% of the 1990 built-up area sat in the flood
  zone; 33.2% of the new growth did. Cities in one country are not independent, so we also
  resampled whole countries: the interval widens to 1.14–1.51 but stays above 1. Without China,
  which holds 74% of the exposed new building, E is 1.29 (1.17–1.51).
- **The finding holds under every robustness check.** E stays above 1, with its whole interval
  above 1, for 10-, 100- and 500-year floods, a 0.5 m depth cut-off, an older version of the flood
  map, a second flood model (WRI Aqueduct, river and coastal), the 2000–2020 and 2020–2025 windows, and looser growth filters (E 1.28 to 1.79).
- **Cities are spreading over floodplains, not seeking them out.** New buildings land in the flood
  zone about as often as the cities' land would give at random (selection ratio S = 0.99). The
  exposure rises because the land around these cities that is left to build on is flood-prone.
- **421 of 590 cities (71%) built into the flood zone faster than their old footprint.** Among the
  195 cities that had a meaningful flood-zone footprint in 1990 (at least 1 km²), which hold 93% of
  the exposed new building, the share is 76% (148 cities). 32 of those are delta cities that already
  had 90% or more of their 1990 footprint in the flood zone, so their E cannot rise much above 1;
  among the other 163, the share is 80% (130 cities).
- **The trend did not stop after 2015.** Across the 680 cities, built-up area inside the flood zone
  grew from 1,054 km² in 1975 to 5,928 km² in 2020, and its share of all built-up area from 20% to
  29%.

## 1. The question

For cities that at least doubled their built-up area between 1990 and 2020, how much of the new
growth landed in the mapped 100-year river flood zone, and is that more or less than before?

A 100-year flood has a 1% chance of happening in any year, about a 26% chance over a 30-year
mortgage. Buildings last 50 years or more, so where a city builds now sets its flood risk for
decades.

The question splits into three numbers per city:

| Question | Number |
|---|---|
| How much new building is in the flood zone? | New built-up in the flood zone, km² |
| Is new growth more exposed than the old city? | Exposure ratio **E** = s_new / s_old |
| Is growth drawn to flood land, or does the city just have a lot of it? | Selection ratio **S** = s_new / s_land |

where s_new is the share of new built-up in the flood zone, s_old the share of the 1990 built-up,
and s_land the share of the city's land (permanent rivers and lakes left out).

## 2. What is new

The broad finding is known. Rentschler et al. (2023, *Nature*) showed settlements growing faster
in flood zones than outside them, by country, 1985–2015, with a commercial flood map. Tellman et al.
(2021, *Nature*) counted people in observed floods. Andreadis et al. (2022, *ERL*) mapped
imperviousness on a global floodplain grid.

This study adds three things: **a city-level ranking** (planners act on cities, not countries),
**fully open inputs and code** (anyone can rerun it or swap the flood map), and **an update past
2015**, with two baselines for each city (its 1990 footprint and its own land).

## 3. Data and method

All inputs are public datasets in the Earth Engine catalogue; nothing was downloaded.

| Input | Dataset | Used for |
|---|---|---|
| Built-up area | GHS-BUILT-S R2023A, 100 m | Built-up m² per cell, every 5 years 1975–2025 |
| Population | GHS-POP R2023A, 2020 | 300,000 filter |
| City outlines | GHS-SMOD R2023A, class 30 "urban centre" | 1,813 cities with 300k+ people |
| Flood zone | JRC GloFAS river flood hazard v2.1, RP100 | Cell is in the flood zone if depth > 0 |
| Permanent water | JRC Global Surface Water 1.4 (≥ 90% occurrence) | Left out of city land |
| Names | USDOS LSIB, FAO GAUL 2025, GeoNames | Country, region, city name |

**Steps.** (1) Turn 2020 urban-centre cells into city polygons. (2) New built-up per 100 m cell =
2020 minus 1990, gains only. (3) Flag cells in the RP100 flood zone. (4) Sum all layers per city on
the native GHSL grid. (5) Compute the shares, E and S. (6) Keep cities with 300k+ people and
built-up growth of at least 2×, and rank them by new km² in the flood zone.

**Global numbers** are computed from summed areas across all cities, not by averaging city
ratios, so large cities count in proportion to their size. The 95% interval for global E comes
from 2,000 bootstrap resamples of the city table.

**Changes from the plan, and why.**

- *Flood map version.* Google has deprecated GloFAS v1, named in the plan. The main run uses v2.1
  so the study stays rerunnable; v1 is kept as a robustness check (E 1.44 vs 1.45).
- *Permanent water.* Rivers and lakes are left out of city land, because nobody can build on them
  and they sit inside the flood zone, which would bias S down.
- *Partial masks.* Earth Engine reads the 30 m water layer with partly masked pixels at 100 m,
  which silently lost up to a fifth of the land in delta cities. All masks are now built on fully
  unmasked images, and a check confirms land plus water equals city area in every city.
- *Growth filter.* Dense cities that grow by filling in rather than spreading out (Dhaka 1.61×,
  Lagos 1.49×) miss the 2× filter, though they are known cases. The headline keeps the plan's 2×
  rule; the export holds every 300k+ city so they stay visible, and the looser filters are
  robustness checks.
- *Reliable city E.* A city's E divides by its 1990 flood-zone built-up. Where that was under
  1 km², E is mostly noise (Indore: E = 10 from shares that round to 0%). Those cities keep their
  numbers but are flagged, and a second count uses only the cities with a real 1990 base.

## 4. Results

### 4.1 Headline

| Measure | Value |
|---|---|
| Fast-growing cities | 680 (of 1,813 with 300k+ people), in 67 countries |
| New built-up, 1990–2020 | 12,544 km² |
| … of which inside the RP100 flood zone | **4,160 km² (33%)** |
| Share of the 1990 city in the flood zone (s_old) | 22.9% |
| Share of new growth in the flood zone (s_new) | 33.2% |
| Share of city land in the flood zone (s_land) | 33.5% |
| **Global exposure ratio E** | **1.45** (95% interval 1.33–1.61; 1.14–1.51 resampling whole countries) |
| Global selection ratio S | 0.99 |
| Cities with E > 1 | 421 of 590 with a defined E (71%) |
| … with at least 1 km² in the flood zone in 1990 | 148 of 195 (76%) |
| … of those, not capped (under 90% of the 1990 city in the flood zone) | 130 of 163 (80%) |
| Capped cities (90%+ of the 1990 city in the flood zone) | 32, holding 15% of the exposed new building |

> **421 of 590 fast-growing cities built into the 100-year flood zone faster than their old
> footprint, adding 4,160 km² of exposed buildings since 1990.**

### 4.2 Exposure rose because cities spread over floodplains

E and S together say what is happening. E = 1.45: new growth is much more flood-exposed than the
1990 cities. S = 0.99: within each city's outline, new buildings land in the flood zone at about
the rate the land itself would give. Put together, these cities' older cores sat mostly on higher
ground, and as they expanded they ran out of it; the land left to build on is a third flood zone,
and new growth filled it at about that rate. This is a geography-and-growth story more than a
choice-of-site story, which matters for policy: zoning that keeps growth off the floodplain has to
offer somewhere else for it to go.

Some cities do go further. 135 of 620 cities have S > 1, building into the flood zone more often
than their land would give, among them Bangkok (E 1.30, S 1.05), Tianjin (1.66, 1.14) and
Wenzhou (1.25, 1.27).

### 4.3 Where

| Region | Cities | New built-up in flood zone, km² | Regional E |
|---|---|---|---|
| East Asia | 261 | 3,091 | 1.42 |
| Southeast Asia | 26 | 652 | 1.29 |
| South Asia | 210 | 220 | 1.26 |
| Southwest Asia | 48 | 81 | 1.04 |
| Africa | 84 | 67 | 1.02 |
| North America | 18 | 28 | 1.03 |
| South America | 25 | 11 | 0.74 |

China alone holds 74% of the exposed new building (3,091 km²), followed by Thailand (8%) and
Vietnam (7%). This is partly real (the Yangtze, Pearl and Mekong deltas urbanised fast) and partly
selection: Chinese cities are the ones that most often doubled their footprint. Without China,
global E is 1.29, still clearly above 1.

**Top ten by new built-up in the flood zone, 1990–2020**

| # | City | km² | E | S |
|---|---|---|---|---|
| 1 | Shanghai, China | 414 | 1.18 | 1.04 |
| 2 | Bangkok, Thailand | 311 | 1.30 | 1.05 |
| 3 | Suzhou, China | 296 | 1.11 | 1.03 |
| 4 | Hangzhou, China | 205 | 1.80 | 1.10 |
| 5 | Shantou, China | 120 | 1.19 | 1.02 |
| 6 | Changzhou, China | 101 | 1.04 | 1.01 |
| 7 | Nantong, China | 91 | 1.01 | 1.00 |
| 8 | Ho Chi Minh City, Vietnam | 84 | 1.43 | 0.83 |
| 9 | Hanoi, Vietnam | 80 | 1.60 | 0.96 |
| 10 | Tianjin, China | 73 | 1.66 | 1.14 |

**By city size.** The pattern holds at every size: E is above 1 for small (300k–1M, E 1.45),
mid-sized (1–5M, E 1.65) and the largest cities (5M+, E 1.32). The 19 largest cities hold 1,767 km²
of the exposed new building, and 58% of their new growth lies in the flood zone, against 25% in
smaller cities. Large delta cities such as Shanghai and Bangkok sit almost entirely on flood land, so
their S is close to 1. The top 20, region and size tables are in `outputs/results_tables.md`.

**The known cases.** Ho Chi Minh City passes the filter (3.0× growth) and ranks 8th, with E 1.43.
Dhaka (E 1.06, 53 km²) and Lagos (E 1.08, 20 km²) also build into the flood zone but grew less than
2×; so did Delhi (E 1.65, 69 km²), Cairo (E 1.20, 53 km²) and Jakarta (E 1.40, 20 km²). The 2× rule
leaves out large, dense cities whose exposure is rising; the all-300k+ check (E 1.73) shows the
finding is stronger, not weaker, when they are included.

### 4.4 Over time

| Year | Built-up inside the flood zone, km² | Share of all built-up |
|---|---|---|
| 1975 | 1,054 | 20.0% |
| 1990 | 1,768 | 22.9% |
| 2000 | 3,154 | 25.6% |
| 2010 | 4,681 | 28.1% |
| 2020 | 5,928 | 29.3% |
| 2025 (projected) | 6,082 | 29.4% |

Across the 680 cities, flood-zone built-up more than tripled between 1990 and 2020 (×3.4) while
total built-up grew ×2.6. The share in the flood zone rose every five years. GHSL's 2025 layer is
a model projection, so the flattening after 2020 is indicative only.

## 5. Robustness

Each check reruns the analysis with one setting changed.

| Check | Cities | Global E | 95% interval |
|---|---|---|---|
| **Main run** (RP100, GloFAS v2.1, > 0 m, 1990–2020, SMOD, ≥ 2×) | 680 | **1.45** | 1.33–1.61 |
| Flood map GloFAS v1 | 680 | 1.44 | 1.33–1.61 |
| Flood map WRI Aqueduct river (~1 km) | 680 | 1.28 | 1.11–1.44 |
| Flood map GloFAS river + Aqueduct coastal | 680 | 1.44 | 1.33–1.59 |
| Flood map Aqueduct river + coastal | 680 | 1.28 | 1.14–1.42 |
| Return period RP10 | 680 | 1.79 | 1.66–1.95 |
| Return period RP500 | 680 | 1.35 | 1.25–1.47 |
| Depth cut-off > 0.5 m | 680 | 1.55 | 1.41–1.72 |
| Window 2000–2020 (same cities) | 682 | 1.37 | 1.25–1.53 |
| Window 2020–2025 (same cities; projected) | 667 | 1.28 | 1.19–1.43 |
| Growth filter ≥ 1.5× | 1,217 | 1.68 | 1.54–1.83 |
| All 300k+ cities | 1,813 | 1.73 | 1.54–1.95 |
| Main run without China | 422 | 1.29 | 1.17–1.51 |

**How wide is the interval really?** The intervals above resample cities as if each were
independent. Cities in one country share rivers, data quirks and planning rules, and China holds
74% of the exposed new building, so the main interval was also computed two more ways:

| Resampling | 95% interval for E = 1.45 |
|---|---|
| Cities (as above) | 1.33–1.61 |
| Cities within each world region | 1.33–1.59 |
| Whole countries (67) | 1.14–1.51 |

Keeping the regional mix fixed barely changes the interval. Resampling whole countries widens it
to 1.14–1.51, mostly because China can be drawn several times or not at all. That is the cautious
interval to quote: new growth is between about 14% and 51% more flood-exposed than the 1990 cities.

**The finding is robust**: global E is above 1 in every check, and so is every interval. A
second, independent flood model (WRI Aqueduct, ~1 km) gives a lower E of 1.28, still clearly above 1;
it is coarser and maps less of these cities as flood-prone (19% of new growth vs 33%). Adding
Aqueduct's coastal flooding to GloFAS leaves E almost unchanged (1.44), so leaving out coastal
floods in the main run does not drive the result.

The pattern across checks is also informative. Frequent floods (RP10) give the highest E, so new
growth is especially concentrated on the most often flooded land. The 0.5 m cut-off raises E, so
the result is not driven by shallow fringe flooding.

**Sanity checks** (plan 6c) all pass: 680 cities (close to the planned ~700), no city with more new
built-up than land, all shares between 0 and 1, land plus water equal to city area, and Dhaka, Lagos
and Ho Chi Minh City present in the 300k+ table.

**Visual audit** (plan 6b): 30 cities drawn at random by region, with Sentinel-2 imagery beside
the flood and growth layers, are ready for marking in `dashboard/audit/`. *Result to be added; the
plan's threshold is 80% passing.*

## 6. Limitations

| Issue | Effect | Handling |
|---|---|---|
| River floods only, larger rivers | Exposure under-counted, especially in coastal deltas | Results stated as a lower bound; coastal flood maps are an extension |
| No flood defences in the map | Protected land counted as exposed | Stated; the 0.5 m check moves E up, not down |
| E has a ceiling of 1 / s_old | 32 delta cities (Changzhou, Nantong, Yancheng, Cần Thơ…) had 90%+ of the 1990 city in the flood zone, so E ≈ 1 by construction even when nearly all new building is flood-prone | Flagged as capped and labelled "almost all in the flood zone already", not "no change"; city counts given with and without them |
| Cities in one country are not independent | Plain bootstrap interval too narrow | Interval also from resampling whole countries: 1.14–1.51 |
| Built-up is modelled from satellites | Errors in single cells, especially 1990 | Sums over whole cities; visual audit |
| Today's flood map applied to 1990 | Rivers may have moved | Accepted: the question is about today's risk |
| Small 1990 flood-zone base | City E unstable below ~1 km² | Flagged; separate count; global E unaffected |
| Growth filter drops dense megacities | Dhaka, Lagos, Delhi, Cairo, Jakarta not in the headline | Shown on the dashboard; all-300k check E = 1.73 |
| Concentration in China | 74% of exposed new building | Reported; E without China = 1.29 (1.17–1.51); dashboard has country filter and per-region rankings |

## 7. What this means

New urban land in fast-growing cities is now a third flood zone, and getting more so. Most of this
is not cities seeking out risky land but running out of safe land. Three things follow:

1. **Planning has to offer an alternative.** Telling cities not to build on the floodplain only
   works if there is somewhere else to put the growth: higher ground with roads and services.
2. **Defences are being built into.** In delta cities where nearly everything is in the mapped
   flood zone, safety depends on dykes and pumps that the flood map does not show. That is a cost
   and a risk carried into the future.
3. **City-level data makes this actionable.** The ranking and the dashboard let a planner,
   journalist or resident see their own city's numbers and how they compare.

## 8. Outputs and reproducibility

| Output | Where |
|---|---|
| City table, 1,813 cities (680 fast-growing) | `outputs/floodplain_cities_main.csv`; with names on the dashboard's CSV download |
| Robustness runs and time series | `outputs/` |
| Interactive dashboard with time-lapse | `dashboard/` (static, no server) |
| Earth Engine App | `gee/app.js` |
| Code | `gee/floodplain_gee.js` (Code Editor), `gee/floodplain.py` (Python), `analysis/` |

The global run takes about 10 minutes in Earth Engine's free non-commercial tier. Anyone can rerun
it from the published code and get the same table.

## References

1. Rentschler, J. et al. (2023). Global evidence of rapid urban growth in flood zones since 1985. *Nature* 622, 87–92.
2. Tellman, B. et al. (2021). Satellite imaging reveals increased proportion of population exposed to floods. *Nature* 596, 80–86.
3. Andreadis, K. M. et al. (2022). Urbanizing the floodplain: global changes of imperviousness in flood-prone areas. *Environmental Research Letters* 17, 104024.
4. Pesaresi, M. and Politis, P. (2023). GHS-BUILT-S R2023A. European Commission, Joint Research Centre.
5. Baugh, C. et al. (2024). Global river flood hazard maps, GloFAS. European Commission, Joint Research Centre.
6. Pekel, J.-F. et al. (2016). High-resolution mapping of global surface water and its long-term changes. *Nature* 540, 418–422.
7. GeoNames geographical database, cities with 15,000+ people. www.geonames.org (CC BY 4.0).
