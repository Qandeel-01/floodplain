"""Unit tests for analysis/build.py (standard library only, no Earth Engine).

    python -m unittest discover -s tests -v
"""
import csv
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "analysis"))
import build  # noqa: E402


def city(name="A", **kw):
    """A city row with every numeric column; kw overrides."""
    c = {k: None for k in build.NUM_COLS}
    c.update({"city_id": "uc_" + name, "name": name, "country": "X", "world_region": "Africa", "region": None,
              "lat": 0.0, "lon": 0.0, "pop2020": 1e6, "growth_ratio": 3.0,
              "built1990_km2": 10.0, "built2020_km2": 30.0, "new_built_km2": 20.0,
              "new_built_in_flood_km2": 4.0, "built1990_in_flood_km2": 1.0,
              "land_km2": 100.0, "land_in_flood_km2": 10.0, "water_km2": 0.0, "total_km2": 100.0,
              "share_new_in_flood": 0.2, "share_1990_in_flood": 0.1, "share_land_in_flood": 0.1,
              "exposure_ratio": 2.0, "selection_ratio": 2.0})
    c.update(kw)
    return c


def with_people(c, ps, pe, psf, pef):
    c.update(pop_start=ps, pop_end=pe, pop_start_in_flood=psf, pop_end_in_flood=pef,
             share_pop_start_in_flood=psf / ps, share_pop_end_in_flood=pef / pe,
             pop_exposure_ratio=(pef / pe) / (psf / ps))
    return c


class ToNum(unittest.TestCase):
    def test_values(self):
        self.assertEqual(build.to_num("1,234.5"), 1234.5)   # Code Editor thousands separators
        self.assertEqual(build.to_num(" 2 "), 2.0)
        for empty in (None, "", "null", "NaN", "None"):
            self.assertIsNone(build.to_num(empty))


class Km(unittest.TestCase):
    def test_distance(self):
        self.assertAlmostEqual(build.km(0, 0, 0, 0), 0)
        self.assertAlmostEqual(build.km(0, 0, 1, 0), 111.2, delta=0.2)   # one degree of latitude


class GlobalMetrics(unittest.TestCase):
    def test_summed_areas_not_averaged_ratios(self):
        big = city("Big", new_built_km2=90, new_built_in_flood_km2=9, built1990_km2=100,
                   built1990_in_flood_km2=5, exposure_ratio=2.0)
        small = city("Small", new_built_km2=10, new_built_in_flood_km2=5, built1990_km2=10,
                     built1990_in_flood_km2=1, exposure_ratio=5.0)
        g = build.global_metrics([big, small])
        # s_new = 14/100, s_old = 6/110
        self.assertAlmostEqual(g["share_new_in_flood"], 0.14)
        self.assertAlmostEqual(g["exposure_ratio"], 0.14 / (6 / 110))
        self.assertEqual(g["n_cities"], 2)
        self.assertEqual(g["cities_exposure_gt_1"], 2)

    def test_no_flood_base_gives_no_e(self):
        g = build.global_metrics([city(built1990_in_flood_km2=0, exposure_ratio=None)])
        self.assertIsNone(g["exposure_ratio"])
        self.assertEqual(g["cities_with_e"], 0)

    def test_reliable_cutoff(self):
        self.assertTrue(build.e_reliable(city(built1990_in_flood_km2=1.0)))
        self.assertFalse(build.e_reliable(city(built1990_in_flood_km2=0.99)))


class PeopleMetrics(unittest.TestCase):
    def test_people_totals_and_ratio(self):
        a = with_people(city("A"), 100, 200, 10, 40)
        b = with_people(city("B"), 300, 400, 30, 40)
        p = build.people_metrics([a, b])
        self.assertEqual((p["pop_start"], p["pop_end"]), (400, 600))
        self.assertEqual((p["pop_start_in_flood"], p["pop_end_in_flood"]), (40, 80))
        self.assertAlmostEqual(p["pop_exposure_ratio"], (80 / 600) / (40 / 400))
        self.assertAlmostEqual(p["share_new_pop_in_flood"], 40 / 200)
        # and it comes through global_metrics
        self.assertAlmostEqual(build.global_metrics([a, b])["pop_exposure_ratio"], p["pop_exposure_ratio"])

    def test_old_export_without_people_columns(self):
        p = build.people_metrics([city("A"), with_people(city("B"), 1, 2, 1, 1)])
        self.assertTrue(all(v is None for v in p.values()))
        self.assertIsNone(build.people_metrics([])["pop_end"])

    def test_no_people_added(self):
        p = build.people_metrics([with_people(city(), 100, 100, 10, 20)])
        self.assertIsNone(p["share_new_pop_in_flood"])
        self.assertAlmostEqual(p["pop_exposure_ratio"], 2.0)


class Bootstrap(unittest.TestCase):
    def test_deterministic_and_brackets_e(self):
        cs = [city(str(i), new_built_in_flood_km2=1 + i % 5, built1990_in_flood_km2=1 + i % 3) for i in range(40)]
        lo1, hi1 = build.bootstrap_e(cs, n=300)
        lo2, hi2 = build.bootstrap_e(cs, n=300)
        self.assertEqual((lo1, hi1), (lo2, hi2))
        e = build.global_metrics(cs)["exposure_ratio"]
        self.assertLessEqual(lo1, e)
        self.assertGreaterEqual(hi1, e)

    def test_summed_e_matches_global_metrics(self):
        cs = [city(str(i), new_built_in_flood_km2=1 + i % 5, built1990_in_flood_km2=1 + i % 3) for i in range(40)]
        self.assertAlmostEqual(build.summed_e(cs), build.global_metrics(cs)["exposure_ratio"])
        self.assertIsNone(build.summed_e([city(built1990_in_flood_km2=0)]))

    def test_region_scheme_keeps_region_counts(self):
        # One region always has E = 4, the other E = 1. Stratifying keeps 30/10 in every
        # resample, so every resample gives the same E and the interval collapses to a point.
        hi = [city(f"a{i}", world_region="East Asia", new_built_in_flood_km2=8.0) for i in range(30)]
        lo = [city(f"b{i}", world_region="Africa", new_built_in_flood_km2=2.0) for i in range(10)]
        a, b = build.bootstrap_e(hi + lo, n=200, scheme="region")
        self.assertAlmostEqual(a, b)
        self.assertAlmostEqual(a, build.summed_e(hi + lo))
        a, b = build.bootstrap_e(hi + lo, n=200, scheme="city")
        self.assertLess(a, b)   # plain resampling lets the mix drift

    def test_country_scheme_is_wider_when_one_country_dominates(self):
        # 30 cities in one country with high E, 30 single-city countries with E = 1.
        big = [city(f"c{i}", country="Big", new_built_in_flood_km2=8.0) for i in range(30)]
        rest = [city(f"r{i}", country=f"K{i}", new_built_in_flood_km2=2.0) for i in range(30)]
        lo_c, hi_c = build.bootstrap_e(big + rest, n=500, scheme="city")
        lo_k, hi_k = build.bootstrap_e(big + rest, n=500, scheme="country")
        self.assertGreater(hi_k - lo_k, hi_c - lo_c)

    def test_unknown_scheme(self):
        with self.assertRaises(ValueError):
            build.bootstrap_e([city()], scheme="nope")


class Capped(unittest.TestCase):
    def test_capped_when_almost_all_of_1990_city_in_flood_zone(self):
        self.assertTrue(build.e_capped(city(share_1990_in_flood=0.95)))
        self.assertTrue(build.e_capped(city(share_1990_in_flood=build.CAPPED_SHARE)))
        self.assertFalse(build.e_capped(city(share_1990_in_flood=0.5)))
        self.assertFalse(build.e_capped(city(share_1990_in_flood=None)))

    def test_counted_and_noted(self):
        cs = [city("a", share_1990_in_flood=0.97), city("b", share_1990_in_flood=0.2)]
        self.assertEqual(build.global_metrics(cs)["cities_capped"], 1)
        self.assertIn("capped", build.city_note(cs[0]))
        self.assertEqual(build.city_note(cs[1]), "")
        self.assertIn("not reliable", build.city_note(city(built1990_in_flood_km2=0.2)))


class BySize(unittest.TestCase):
    def test_bands(self):
        rows = build.by_size([city("a", pop2020=5e5), city("b", pop2020=2e6), city("c", pop2020=3e6)])
        self.assertEqual([(r["band"], r["n_cities"]) for r in rows], [("300k–1M", 1), ("1–5M", 2)])


class ReadCities(unittest.TestCase):
    def write(self, header, row):
        fh = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, newline="", encoding="utf-8")
        w = csv.writer(fh)
        w.writerow(header)
        w.writerow(row)
        fh.close()
        self.addCleanup(Path(fh.name).unlink)
        return Path(fh.name)

    def test_people_columns_and_region_names(self):
        p = self.write(["city_id", "name", "world_region", "lat", "lon", "pop_end_in_flood", "exposure_ratio"],
                       ["", "Q", "S Asia", "23.5", "90.25", "1,500", ""])
        [c] = build.read_cities(p)
        self.assertEqual(c["world_region"], "South Asia")
        self.assertEqual(c["pop_end_in_flood"], 1500)
        self.assertIsNone(c["exposure_ratio"])
        self.assertIsNone(c["pop_start"])                 # column absent: None, no error
        self.assertEqual(c["city_id"], "uc_23.500_90.250")

    def test_real_main_export_still_reads(self):
        path = build.OUT_DIR / "floodplain_cities_main.csv"
        if not path.exists():
            self.skipTest("no main export")
        cs = build.read_cities(path)
        self.assertGreater(len(cs), 500)
        self.assertTrue(all(c["city_id"] for c in cs))


class SanityChecks(unittest.TestCase):
    def test_people_share_out_of_range_fails(self):
        bad = with_people(city("Bad"), 100, 100, 10, 10)
        bad["share_pop_end_in_flood"] = 1.5
        checks = {c["check"]: c for c in build.sanity_checks([bad], [bad])}
        self.assertFalse(checks["All shares between 0 and 1"]["pass"])
        self.assertIn("Bad", checks["All shares between 0 and 1"]["detail"])

    def test_good_rows_pass_and_old_rows_ok(self):
        rows = [with_people(city("A"), 100, 200, 10, 40), city("B")]   # B: no people columns
        checks = {c["check"]: c for c in build.sanity_checks(rows, rows)}
        self.assertTrue(checks["All shares between 0 and 1"]["pass"])
        self.assertTrue(checks["Land + water = city area (within 1%)"]["pass"])
        self.assertFalse(checks["Dhaka, Lagos and Ho Chi Minh City appear (all 300k+ cities)"]["pass"])


class ResultsTables(unittest.TestCase):
    def test_people_section_only_with_people_data(self):
        a = with_people(city("Alpha", rank=1), 1e6, 3e6, 1e5, 6e5)
        b = with_people(city("Beta", rank=2), 1e6, 2e6, 2e5, 2.5e5)
        md = build.results_tables([a, b], [], [], n_top=2)
        self.assertIn("## People in the flood zone", md)
        people = md.split("## People in the flood zone")[1]
        # ordered by people added in the flood zone: Alpha +0.5 M, Beta +0.05 M
        self.assertLess(people.index("Alpha"), people.index("Beta"))
        self.assertIn("0.3 M of 2.0 M people", people)
        no_people = build.results_tables([city("Gamma", rank=1)], [], [], n_top=1)
        # no people columns: the section says the numbers are pending, instead of showing a table
        self.assertIn(build.PEOPLE_PENDING, no_people)
        self.assertNotIn("Top 1 by added people", no_people)


if __name__ == "__main__":
    unittest.main()
