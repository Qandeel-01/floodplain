# Building into the Floodplain

For cities that at least doubled their built-up area between 1990 and 2020, how much of the new
growth landed in the mapped 100-year river flood zone, and is that more or less than before?

Full plan: [docs/Floodplain_Plan_and_Methodology.pdf](docs/Floodplain_Plan_and_Methodology.pdf)

## What's in the project

| Part | Where | Runs on |
|---|---|---|
| Steps 1 to 5: city outlines, growth, flood mask, per-city sums, metrics | `gee/floodplain_gee.js` | Google Earth Engine Code Editor |
| Step 6 and later work: sanity checks, ranking, bootstrap CI, robustness table, charts | `analysis/` (to do) | Python on the ~700-row CSV |
| Exported CSVs (city table, summary, one per variant) | `outputs/` | — |
| Interactive map (deliverable 3) | `gee/app.js` (to do) | Earth Engine App, free hosting |

You don't need a server, database or custom dashboard. Earth Engine does the heavy compute, the
result is a CSV under 1 MB, and the public map is an Earth Engine App.

## Metrics

- `share_new_in_flood` s_new, `share_1990_in_flood` s_old, `share_land_in_flood` s_land
- `exposure_ratio` E = s_new / s_old (empty when s_old = 0)
- `selection_ratio` S = s_new / s_land

## Running

1. Register a non-commercial Earth Engine Cloud project.
2. Paste `gee/floodplain_gee.js` into code.earthengine.google.com and click Run.
3. In the Tasks tab, run both exports. The CSVs go to the `floodplain` Drive folder. Copy them into `outputs/`.

## 6-week plan

| Week | Deliverable |
|---|---|
| W1 | Three-city test (Dhaka, Lagos, Ho Chi Minh City) |
| W2 | Full city CSV, ~700 rows, sanity checks pass |
| W3 | Robustness table (RP, flood map, depth, window, outlines, filter) |
| W4 | Visual audit of 30 cities (≥80% pass), bootstrap CI for global E |
| W5 | Ranking, regional breakdown, scatter chart, city maps |
| W6 | Report, public CSV, script and EE App |
