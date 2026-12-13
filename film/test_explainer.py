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


if __name__ == "__main__":
    unittest.main()
