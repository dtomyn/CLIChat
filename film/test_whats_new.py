"""Checks for the "What's new in Lumen" film (film/make_whats_new.py). Run from the repository root:
  .venv\\Scripts\\python -m unittest discover -s film -p "test_*.py" -v
"""
import re
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
SRC = (HERE / "make_whats_new.py").read_text(encoding="utf-8")


class WhatsNewTests(unittest.TestCase):
    def test_import_leaves_the_shared_pipeline_alone(self):
        # In a fresh process, so an earlier import elsewhere can't hide a change made at import time.
        names = ("LINES", "NAME", "VO", "WORK", "REC", "SEEDS", "RERECORD", "COLD_TITLE", "COLD_OPEN", "STAMPS", "WORKSPACE")
        code = ("import sys; sys.path.insert(0, sys.argv[1]); import make_video as mv; "
                f"names = {names!r}; before = {{k: getattr(mv, k) for k in names}}; import make_whats_new; "
                "changed = [k for k in names if getattr(mv, k) is not before[k]]; print(','.join(changed)); "
                "sys.exit(1 if changed or mv.NAME != 'lumen-explainer-v4' else 0)")
        r = subprocess.run([sys.executable, "-c", code, str(HERE)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_own_files(self):
        import make_whats_new as wn
        self.assertEqual(wn.NAME, "lumen-whats-new")
        self.assertEqual(wn.WORK.name, ".work-whats-new")
        self.assertEqual(wn.REC.parent.name, "whats-new")
        self.assertEqual([p.parent.name for p in wn.SEEDS], ["v5"])
        self.assertFalse(wn.TEAM.is_relative_to(wn.FILM.parent))  # Lumen refuses a team library inside its own folder

    def test_wording(self):
        import filmcut
        import make_whats_new as wn
        for k, t in wn.LINES.items():
            self.assertEqual(filmcut.forbidden(t), [], k)
        for t in [*wn.CHAPTERS.values(), wn.COLD_TITLE]:
            self.assertEqual(filmcut.forbidden(t), [], t)

    def test_every_line_is_said_and_every_said_line_exists(self):
        import make_whats_new as wn
        said = set(re.findall(r'\.say\("(\w+)"\)', SRC))
        self.assertEqual(said | {"cold"}, set(wn.LINES))  # "cold" is placed by mv.finish, not said

    def test_storyboard_covers_every_line_once_in_order(self):
        import make_whats_new as wn
        keys = [k for _, _, ks in wn.SCENES for k in ks]
        self.assertEqual(keys, list(wn.LINES))

    def test_cold_open_marks_exist(self):
        import make_whats_new as wn
        for mark, _ in wn.COLD:
            self.assertIn(f'd.mark("{mark}", "start")', SRC, mark)
            self.assertIn(f'd.mark("{mark}", "end")', SRC, mark)

    def test_never_zooms_into_an_answer(self):
        # An answer is shown, never enlarged to be read: the film is about Lumen, not about what an answer found.
        for target in re.findall(r'\.zoom\(f?"([^"]+)"', SRC):
            self.assertIsNone(re.search(r"\.md\b", target), target)

    def test_ai_is_said_as_two_letters(self):
        # Kokoro reads "A I" as the article "a" plus "I"; "AI" comes out as "ay-eye".
        import make_whats_new as wn
        from kokoro_onnx.tokenizer import Tokenizer
        tok = Tokenizer()
        for k, t in wn.LINES.items():
            self.assertIsNone(re.search(r"\bA I\b", t), k)
            if re.search(r"\bAI\b", t):
                self.assertIn("eɪˈaɪ", tok.phonemize(t, "en-us"), k)


if __name__ == "__main__":
    unittest.main()
