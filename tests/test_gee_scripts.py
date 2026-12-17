"""Checks on the Earth Engine scripts that need no Earth Engine login.

The Python script and the Code Editor script must stay in step (same columns), and the new
command-line options must parse.
"""
import re
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "gee"))
sys.path.insert(0, str(ROOT / "analysis"))
try:
    import ee  # noqa: F401
except ImportError:
    # Nothing here talks to Earth Engine, so a stand-in module lets these tests run on a
    # machine (or CI runner) without earthengine-api installed.
    sys.modules["ee"] = types.ModuleType("ee")
    sys.modules["ee"].Initialize = lambda *a, **k: None
import floodplain  # noqa: E402
import build  # noqa: E402

PEOPLE = ["pop_start", "pop_end", "pop_start_in_flood", "pop_end_in_flood",
          "share_pop_start_in_flood", "share_pop_end_in_flood", "pop_exposure_ratio"]


def js_cols():
    js = (ROOT / "gee" / "floodplain_gee.js").read_text(encoding="utf-8")
    body = re.search(r"var COLS = \[(.*?)\];", js, re.S).group(1)
    return re.findall(r"'([a-z0-9_]+)'", body)


class Columns(unittest.TestCase):
    def test_python_and_js_export_the_same_columns(self):
        self.assertEqual(floodplain.COLS, js_cols())

    def test_people_columns_exported_and_read(self):
        for k in PEOPLE:
            self.assertIn(k, floodplain.COLS)
            self.assertIn(k, build.NUM_COLS)

    def test_old_columns_kept_in_place(self):
        # existing CSV readers rely on the first 24 columns not moving
        self.assertEqual(floodplain.COLS[:3], ["city_id", "name", "country"])
        self.assertEqual(floodplain.COLS[23], "passes_filter")

    def test_js_computes_every_people_column(self):
        js = (ROOT / "gee" / "floodplain_gee.js").read_text(encoding="utf-8")
        for k in PEOPLE:
            self.assertRegex(js, rf"\b{k}:", k)


class Cli(unittest.TestCase):
    def run_main(self, *args):
        with mock.patch.object(sys, "argv", ["floodplain.py", *args]), \
                mock.patch.object(floodplain.ee, "Initialize"), \
                mock.patch.object(floodplain, "run_outlines") as ro, \
                mock.patch.object(floodplain, "run_export") as rx:
            floodplain.main()
        return ro, rx

    def test_outlines_flag_runs_only_step_one(self):
        ro, rx = self.run_main("--outlines", "--outline", "cluster", "--tile-scale", "16")
        ro.assert_called_once()
        rx.assert_not_called()
        cfg = ro.call_args.args[0]
        self.assertEqual((cfg.outline, cfg.tile_scale), ("cluster", 16))
        self.assertEqual(floodplain.outlines_asset_id(cfg),
                         "projects/ee-qandeelf2003/assets/floodplain_outlines_cluster")

    def test_step_two_export(self):
        asset = "projects/ee-qandeelf2003/assets/floodplain_outlines_cluster"
        ro, rx = self.run_main("--export", "--variant", "cluster", "--outline", "cluster",
                               "--ucdb-asset", asset)
        ro.assert_not_called()
        self.assertEqual(rx.call_args.args[0].ucdb_asset, asset)

    def test_cluster_has_a_robustness_label(self):
        self.assertIn("cluster", build.VARIANT_LABELS)


if __name__ == "__main__":
    unittest.main()
