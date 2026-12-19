# Sanity report

| Check | Result | Detail |
|---|---|---|
| City count close to 700 | PASS | 680 cities |
| No city with new built-up larger than its land area | PASS | none |
| Land + water = city area (within 1%) | PASS | all cities |
| All shares between 0 and 1 | PASS | none |
| Dhaka, Lagos and Ho Chi Minh City appear (all 300k+ cities) | PASS | Dhaka 1.61× (below 2×), Lagos 1.49× (below 2×), Ho Chi Minh City 3.03× |
| Cities without E are reported separately | PASS | 90 cities had no flood-zone built-up at the start |

Global E = 1.445 (95% CI 1.330–1.613), 421 of 590 cities with E > 1, 4160 km² new built-up in the flood zone.
With at least 1 km² of flood-zone built-up in 1990 (reliable city E): 148 of 195 cities with E > 1.
32 cities had at least 90% of their 1990 built-up in the flood zone, so their E is capped near 1.
Robust across variants: yes

95% interval for global E by bootstrap scheme (2000 resamples, 67 countries):

- Cities resampled (main): 1.330–1.613
- Stratified by world region: 1.327–1.594
- Whole countries resampled (cluster): 1.141–1.509

People in the flood zone: not in this export. The current outputs/*.csv predate the GHS-POP columns; re-run the main export (gee/floodplain.py --export) to add them.
