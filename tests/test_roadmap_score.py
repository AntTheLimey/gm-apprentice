"""scripts/roadmap_score.py: Score = (Impact x 2 + Urgency) / Effort."""
import importlib.util
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location(
    "roadmap_score", Path(__file__).resolve().parent.parent / "scripts" / "roadmap_score.py")
rs = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rs)


class Score(unittest.TestCase):
    def test_the_formula_with_each_effort(self):
        for effort, want in (("S", 11.0), ("M", 5.5), ("L", 3.67), ("XL", 2.75)):
            self.assertEqual(rs.score({"impact": 4, "urgency": 3, "effort": effort}), want, effort)

    def test_an_item_missing_a_part_is_left_alone(self):
        for item in ({"urgency": 3, "effort": "S"}, {"impact": 4, "effort": "S"},
                     {"impact": 4, "urgency": 3}, {"impact": 4, "urgency": 3, "effort": "XXL"}):
            self.assertIsNone(rs.score(item), item)


if __name__ == "__main__":
    unittest.main()
