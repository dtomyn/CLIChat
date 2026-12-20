"""Checks for the overview film, explainer v7 (film/make_overview.py). Run from the repository root:
  .venv\\Scripts\\python -m unittest discover -s film -p "test_*.py" -v
"""
import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
SRC = (HERE / "make_overview.py").read_text(encoding="utf-8")

# As in test_explainer.py: the narration names the kind of thing an answer is, never what it found.
RESULT_PHRASES = [r"\bamber\b", r"\btrending\b", r"\bslipp", r"working days", r"\bpercent\b", r"\bcritical path\b",
                  r"over ?allocated", r"\bbottleneck\b", r"\bmajor\b", r"\bneeds changes\b", r"\bred status\b", r"\d"]


class OverviewTests(unittest.TestCase):
    def test_import_leaves_the_shared_pipeline_alone(self):
        # In a fresh process, so an earlier import elsewhere can't hide a change made at import time.
        names = ("LINES", "NAME", "VO", "WORK", "REC", "SEEDS", "RERECORD", "COLD_TITLE", "COLD_OPEN", "STAMPS", "WORKSPACE")
        code = ("import sys; sys.path.insert(0, sys.argv[1]); import make_video as mv; "
                f"names = {names!r}; before = {{k: getattr(mv, k) for k in names}}; import make_overview; "
                "changed = [k for k in names if getattr(mv, k) is not before[k]]; print(','.join(changed)); "
                "sys.exit(1 if changed or mv.NAME != 'lumen-explainer-v4' else 0)")
        r = subprocess.run([sys.executable, "-c", code, str(HERE)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_own_files(self):
        import make_overview as ov
        self.assertEqual(ov.NAME, "lumen-explainer-v7")
        self.assertEqual(ov.WORK.name, ".work-explainer-v7")
        self.assertEqual(ov.WORKSPACE.parent, ov.WORK)
        self.assertEqual(ov.REC.parent.name, "v7")
        self.assertEqual(ov.OUTPUTS.parent, ov.REC.parent)
        self.assertEqual(ov.VO.name, "v7")
        self.assertEqual([p.parent.name for p in ov.SEEDS], ["v5", "whats-new"])
        self.assertFalse(ov.TEAM.is_relative_to(ov.FILM.parent))  # Lumen refuses a team library inside its own folder

    def test_seed_keeps_one_copy_of_each_answer(self):
        import make_overview as ov
        import make_video as mv
        saved = (mv.SEEDS, mv.WORKSPACE, mv.REC, mv.RERECORD, ov.REC)
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            one = {"runs": {"k1": [{"prompt": "a", "events": [{"t": 1}]}]}, "completes": {"c1": [{"prompt": "t", "text": "x"}]}}
            two = {"runs": {"k1": [{"prompt": "a", "events": [{"t": 1}]}, {"prompt": "a", "events": [{"t": 2}]}]},
                   "completes": {"c1": [{"prompt": "t", "text": "x"}], "c2": [{"prompt": "u", "text": "y"}]}}
            for name, rec in (("one", one), ("two", two)):
                (tmp / name).mkdir()
                (tmp / name / "recording.json").write_text(json.dumps(rec), encoding="utf-8")
            try:
                mv.SEEDS = [tmp / "one" / "recording.json", tmp / "two" / "recording.json"]
                mv.WORKSPACE, mv.RERECORD = tmp / "Lumen", []
                mv.REC = ov.REC = tmp / "out" / "recording.json"
                ov.build_seed()
                got = json.loads(ov.REC.read_text(encoding="utf-8"))
            finally:
                mv.SEEDS, mv.WORKSPACE, mv.REC, mv.RERECORD, ov.REC = saved
        self.assertEqual([a["events"][0]["t"] for a in got["runs"]["k1"]], [1, 2])
        self.assertEqual(len(got["completes"]["c1"]), 1)
        self.assertEqual(len(got["completes"]["c2"]), 1)

    def test_map_setup_changes_only_the_photo_rule(self):
        # The film's map check sees the requirements document's photo rule as before the sample's change, then as shipped.
        import zipfile
        import make_overview as ov
        brd = ov.mv.ROOT / "samples" / "aidlc" / ov.BRD
        with zipfile.ZipFile(brd) as z:
            body = z.read("word/document.xml").decode("utf-8")
        self.assertEqual(body.count(ov.PHOTO_NOW), 1)
        self.assertEqual(body.count(ov.PHOTO_BEFORE), 0)
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "brd.docx"
            copy.write_bytes(brd.read_bytes())
            ov.set_docx_text(copy, ov.PHOTO_NOW, ov.PHOTO_BEFORE)
            with zipfile.ZipFile(brd) as a, zipfile.ZipFile(copy) as b:
                self.assertEqual(a.namelist(), b.namelist())
                for name in a.namelist():
                    if name != "word/document.xml":
                        self.assertEqual(a.read(name), b.read(name), name)
                self.assertEqual(b.read("word/document.xml").decode("utf-8"), body.replace(ov.PHOTO_NOW, ov.PHOTO_BEFORE))
        icd = (ov.mv.ROOT / "samples" / "aidlc" / ov.ICD).read_text(encoding="utf-8")
        self.assertEqual(icd.count(ov.ICD_NOW), 1)

    def test_quiz_quotes_are_lines_of_the_document(self):
        import make_overview as ov
        doc = (ov.mv.ROOT / "samples" / "aidlc" / ov.WOW).read_text(encoding="utf-8")
        for q in ov.QUIZ:
            self.assertIn(q["quote"], doc, q["q"])
            self.assertEqual(len(q["choices"]), 4)

    def test_wording(self):
        import filmcut
        import make_overview as ov
        for k, t in ov.LINES.items():
            self.assertEqual(filmcut.forbidden(t), [], k)
        for t in [*ov.CHAPTERS.values(), ov.COLD_TITLE]:
            self.assertEqual(filmcut.forbidden(t), [], t)

    def test_lines_never_read_out_results(self):
        import make_overview as ov
        for k, t in ov.LINES.items():
            t = t.replace("Microsoft 365", "Microsoft")  # a product name, not a figure
            for p in RESULT_PHRASES:
                self.assertIsNone(re.search(p, t, re.I), f"{k}: {p}")

    def test_every_line_is_said_and_every_said_line_exists(self):
        import make_overview as ov
        said = set(re.findall(r'\.say\("(\w+)"\)', SRC))
        self.assertEqual(said | {"cold"}, set(ov.LINES))  # "cold" is placed by mv.finish, not said

    def test_storyboard_covers_every_line_once_in_order(self):
        import make_overview as ov
        keys = [k for _, _, ks in ov.SCENES for k in ks]
        self.assertEqual(keys, list(ov.LINES))

    def test_said_in_storyboard_order(self):
        import make_overview as ov
        said = [k for k in re.findall(r'\.say\("(\w+)"\)', SRC)]
        self.assertEqual(said, [k for k in ov.LINES if k != "cold"])

    def test_cold_open_marks_exist(self):
        import make_overview as ov
        for mark, _ in ov.COLD:
            self.assertIn(f'd.mark("{mark}", "start")', SRC, mark)
            self.assertIn(f'd.mark("{mark}", "end")', SRC, mark)

    def test_never_zooms_into_an_answer(self):
        # An answer is shown, never enlarged to be read: the film is about Lumen, not about what an answer found.
        for target in re.findall(r'\.zoom\(f?"([^"]+)"', SRC):
            self.assertIsNone(re.search(r"\.md\b|run-decision|run-facts", target), target)
            self.assertNotEqual(target.strip(), ".msg.assistant:last-child", target)

    def test_ai_is_said_as_two_letters(self):
        # Kokoro reads "A I" as the article "a" plus "I"; "AI" comes out as "ay-eye".
        import make_overview as ov
        from kokoro_onnx.tokenizer import Tokenizer
        tok = Tokenizer()
        for k, t in ov.LINES.items():
            self.assertIsNone(re.search(r"\bA I\b", t), k)
            if re.search(r"\bAI\b", t):
                self.assertIn("eɪˈaɪ", tok.phonemize(t, "en-us"), k)


if __name__ == "__main__":
    unittest.main()
