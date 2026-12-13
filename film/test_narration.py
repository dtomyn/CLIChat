"""Pronunciation checks for the narration of the v4 explainer, the v2 how-to and the workflow tour.

Run with the Kokoro environment's Python, from the repository root:
  .venv\\Scripts\\python.exe -m unittest film/test_narration.py
"""
import importlib
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import make_video  # noqa: E402

WRITE_SRT = make_video.write_srt  # make_howto swaps in its own when imported
FILMS = ("make_video", "make_howto", "make_workflow_tour")


def lines():
    for name in FILMS:
        for key, text in importlib.import_module(name).LINES.items():
            yield f"{name}.{key}", text


class NarrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from kokoro_onnx.tokenizer import Tokenizer
        cls.tok = Tokenizer()

    def test_ai_is_said_as_two_letters(self):
        # Kokoro reads "A I" as the article "a" plus "I" ("uh eye"); "AI" comes out as "ay-eye".
        for where, text in lines():
            self.assertIsNone(re.search(r"\bA I\b", text), where)
            if re.search(r"\bAI\b", text):
                self.assertIn("eɪˈaɪ", self.tok.phonemize(text, "en-us"), where)

    def test_ids_is_said_as_eye_dees(self):
        # "I Ds" comes out as "eye dee-ess" and "IDs" drops the plural; "I Dees" says "eye deez".
        for where, text in lines():
            self.assertIsNone(re.search(r"\bI ?Ds\b", text), where)
            if "I Dees" in text:
                self.assertIn("aɪ dˈiːz", self.tok.phonemize(text, "en-us"), where)

    def test_captions_write_ids(self):
        out = HERE / "out" / "_test_captions.srt"
        try:
            WRITE_SRT([(0.0, 4.0, "New I Dees that trace to nothing, I D by I D, not by asking the AI.")], out)
            text = out.read_text(encoding="utf-8")
        finally:
            out.unlink(missing_ok=True)
        self.assertIn("New IDs that trace", text)
        self.assertIn("ID by ID", text)


if __name__ == "__main__":
    unittest.main()
