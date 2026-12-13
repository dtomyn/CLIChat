import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


class V4DefaultsTests(unittest.TestCase):
    def test_cold_title_default_is_v4s(self):
        import make_video as mv
        self.assertEqual(mv.COLD_TITLE, "A change request, start to finish")


RESULT_PHRASES = [r"\bamber\b", r"\btrending\b", r"\bslipp", r"working days", r"\bpercent\b", r"\bcritical path\b",
                  r"over ?allocated", r"\bbottleneck\b", r"\btwenty four\b", r"\bforty (two|seven)\b", r"\bfifty three\b",
                  r"\bmajor\b", r"\bneeds changes\b", r"\bopts? out\b", r"\bconsent\b", r"\bwithdrawn\b", r"photo rule",
                  r"\bsms\b", r"\bs m s\b", r"\bred status\b", r"\d"]


class ExplainerTests(unittest.TestCase):
    def test_import_leaves_v4_alone(self):
        import make_video as mv
        names = ("LINES", "NAME", "VO", "WORK", "REC", "SEEDS", "RERECORD", "COLD_TITLE", "COLD_OPEN", "STAMPS")
        before = {k: getattr(mv, k) for k in names}
        import make_explainer  # noqa: F401
        for k, v in before.items():
            self.assertIs(getattr(mv, k), v, k)
        self.assertEqual(mv.NAME, "lumen-explainer-v4")

    def test_seeds_put_v4_first(self):
        import make_explainer as ex
        self.assertEqual([p.parent.name for p in ex.SEEDS], ["v4", "howto-v2"])

    def test_lines_wording(self):
        import filmcut
        import make_explainer as ex
        for k, t in ex.LINES.items():
            self.assertEqual(filmcut.forbidden(t), [], k)

    def test_lines_never_read_out_results(self):
        import make_explainer as ex
        for k, t in ex.LINES.items():
            t = t.replace("Microsoft 365", "Microsoft")  # a product name, not a figure
            for p in RESULT_PHRASES:
                self.assertIsNone(re.search(p, t, re.I), f"{k}: {p}")

    def test_chapter_titles_wording(self):
        import filmcut
        import make_explainer as ex
        for t in [*ex.CHAPTERS.values(), ex.COLD_TITLE]:
            self.assertEqual(filmcut.forbidden(t), [], t)

    def test_every_line_is_said_and_every_said_line_exists(self):
        import make_explainer as ex
        src = (HERE / "make_explainer.py").read_text(encoding="utf-8")
        said = set(re.findall(r'\.say\("(\w+)"\)', src))
        self.assertEqual(said | {"cold"}, set(ex.LINES))  # "cold" is placed by mv.finish, not said


if __name__ == "__main__":
    unittest.main()
