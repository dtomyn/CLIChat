import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import filmcut  # noqa: E402

V3 = Path(__file__).resolve().parents[1] / "film" / "recordings" / "v3" / "recording.json"


def v3():
    return json.loads(V3.read_text(encoding="utf-8"))


class FilmcutTests(unittest.TestCase):
    def test_key_of_matches_recorder(self):
        runs = v3()["runs"]
        checked = 0
        for key, lst in runs.items():
            p = lst[0]["prompt"]
            if len(p) < 300:
                self.assertEqual(filmcut.key_of(p), key)
                checked += 1
        self.assertGreater(checked, 0)
        self.assertEqual(filmcut.key_of("Write user stories for a self-service password reset"), "89dcdf8fb7148803")

    def test_drop_prompt(self):
        rec = v3()
        before = json.dumps(rec, sort_keys=True)
        out = filmcut.drop_prompt(rec, "Which agent should I use to check our budget against actuals?")
        self.assertNotIn("2d17f4502fe21678", out["runs"])
        self.assertEqual(len(out["runs"]), 9)
        self.assertEqual(json.dumps(rec, sort_keys=True), before)

    def test_real_seconds(self):
        rec = {"runs": {"k": [{"prompt": "Assess the change  request", "events": [{"t": 500}, {"t": 61000}]}]}}
        self.assertEqual(filmcut.real_seconds(rec, "Assess the change request"), 61.0)

    def test_real_seconds_ambiguous_prefix_raises(self):
        with self.assertRaises(ValueError):
            filmcut.real_seconds(v3(), "Refine the business requirements")

    def test_real_seconds_same_stored_prompt_is_one_sequence(self):
        p = "Write a short functional design" + "x" * 269  # stored prompts are cut at 300 characters
        rec = {"runs": {"k1": [{"prompt": p, "events": [{"t": 41000}]}], "k2": [{"prompt": p, "events": [{"t": 54000}]}]}}
        self.assertEqual(filmcut.real_seconds(rec, "Write a short functional design", 0), 41.0)
        self.assertEqual(filmcut.real_seconds(rec, "Write a short functional design", 1), 54.0)
        with self.assertRaises(IndexError):
            filmcut.real_seconds(rec, "Write a short functional design", 2)

    def test_real_seconds_missing_raises(self):
        rec = {"runs": {"k": [{"prompt": "Assess it", "events": [{"t": 1000}]}]}}
        with self.assertRaises(KeyError):
            filmcut.real_seconds(rec, "Nothing like this")
        with self.assertRaises(IndexError):
            filmcut.real_seconds(rec, "Assess", nth=1)

    def test_real_label(self):
        self.assertIsNone(filmcut.real_label(29.9))
        self.assertEqual(filmcut.real_label(30), "Real time: 30 s")
        self.assertEqual(filmcut.real_label(130), "Real time: 2 min 10 s")
        self.assertEqual(filmcut.real_label(120.2), "Real time: 2 min")

    def _film(self):
        frames = [("f%d.png" % t, float(t)) for t in range(100, 131)]
        events = [
            {"t": 110.0, "kind": "mark", "id": "a", "edge": "start"},
            {"t": 116.0, "kind": "mark", "id": "a", "edge": "end"},
            {"t": 120.0, "kind": "mark", "id": "b", "edge": "start"},
            {"t": 122.0, "kind": "mark", "id": "b", "edge": "end"},
        ]
        return frames, events

    def test_cold_open(self):
        frames, events = self._film()
        f0, e0 = list(frames), [dict(e) for e in events]
        nf, ne = filmcut.cold_open(frames, events, [("a", 2.0), ("b", 1.0)], "cold", 4)
        self.assertEqual((frames, events), (f0, e0))
        self.assertEqual(nf[0], ("f110.png", 100.0))
        self.assertIn(("f120.png", 103.0), nf)
        self.assertIn(("f100.png", 105.0), nf)
        voice = [e for e in ne if e["kind"] == "voice"]
        self.assertEqual(len(voice), 1)
        self.assertEqual(voice[0]["id"], "cold")
        self.assertAlmostEqual(voice[0]["t"], 100.4)
        whooshes = sorted(e["t"] for e in ne if e["kind"] == "whoosh")
        self.assertEqual(whooshes, [100.0, 103.0])
        self.assertTrue(all(e.get("soft") for e in ne if e["kind"] == "whoosh"))
        self.assertIn(115.0, [e["t"] for e in ne if e["kind"] == "mark" and e["id"] == "a" and e["edge"] == "start"])
        self.assertEqual([e["t"] for e in ne], sorted(e["t"] for e in ne))

    def test_cold_open_missing_mark_raises(self):
        frames, events = self._film()
        with self.assertRaises(ValueError) as cm:
            filmcut.cold_open(frames, events, [("nope", 1.0)], "cold", 4)
        self.assertIn("nope", str(cm.exception))

    def test_chapter_lines(self):
        s = 1000.0
        ev = lambda dt, t: {"kind": "chapter", "title": t, "t": s + dt}
        self.assertEqual(filmcut.chapter_lines([ev(0.2, "A"), ev(20, "B"), ev(95, "C")], s),
                         ["0:00 A", "0:20 B", "1:35 C"])
        with self.assertRaises(ValueError):
            filmcut.chapter_lines([ev(0.2, "A"), ev(20, "B")], s)
        with self.assertRaises(ValueError):
            filmcut.chapter_lines([ev(0.2, "A"), ev(20, "B"), ev(25, "C")], s)

    def test_forbidden(self):
        self.assertEqual(filmcut.forbidden("Run a health check on the project plan"), [])
        for t in ("as in plans 19 to 27", "see PR #34", "the Claude CLI", "from the design doc"):
            self.assertTrue(filmcut.forbidden(t), t)


if __name__ == "__main__":
    unittest.main()
