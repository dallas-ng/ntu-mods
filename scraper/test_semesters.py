"""Run: python3 -m unittest test_semesters (from scraper/)"""

import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

import semesters


class Dates(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.api = Path(tmp.name)
        for d in ("metadata", "exams"):
            (self.api / d).mkdir()
        ends = {"2026;1": "2026-12-04", "2026;2": "2027-05-07"}
        calendar = {"2026": {"semesters": {k: {"revisionAndExams": {"end": v}} for k, v in ends.items()}}}
        (self.api / "calendar.json").write_text(json.dumps(calendar))

    def exam(self, key, day):
        (self.api / "exams" / f"{key}.json").write_text(json.dumps({"SC1005": {"date": day}}))

    def due(self, listed, today):
        return semesters.due(listed, date.fromisoformat(today), self.api)

    def current(self, codes, today):
        return semesters.current(codes, date.fromisoformat(today), self.api)

    def test_semester_1_keeps_refreshing_until_its_exams_end(self):
        listed = ["2026;2", "2026;1", "2025;2", "2025;S"]
        self.assertEqual(self.due(listed, "2026-12-04"), ["2026;1", "2026;2"])
        self.assertEqual(self.due(listed, "2026-12-05"), ["2026;2"])

    def test_special_term_refreshes_until_the_next_semester_1(self):
        # NTU lists special terms last, whatever the year.
        listed = ["2026;2", "2026;1", "2025;S", "2026;S", "2026;T"]
        self.assertEqual(self.due(listed, "2027-05-07"), ["2026;2", "2026;S", "2026;T"])
        self.assertEqual(self.due(listed, "2027-05-08"), ["2026;S", "2026;T"])
        self.assertEqual(self.due(["2027;1", *listed], "2027-06-20"), ["2027;1"])

    def test_new_semester_without_dates_is_due_and_an_old_one_is_not(self):
        self.assertEqual(self.due(["2027;1", "2024;2"], "2027-06-20"), ["2027;1"])

    def test_an_exam_after_the_calendar_period_keeps_the_semester_open(self):
        self.exam("2026_1", "7 December 2026")
        self.assertEqual(self.due(["2026;2", "2026;1"], "2026-12-06"), ["2026;1", "2026;2"])

    def test_special_term_becomes_current_only_after_semester_2_exams(self):
        codes = ["2026;1", "2026;S", "2026;2"]
        self.assertEqual(self.current(codes, "2027-05-07"), "2026;2")
        self.assertEqual(self.current(codes, "2027-05-08"), "2026;S")
        self.assertEqual(self.current([*codes, "2027;1"], "2027-06-20"), "2027;1")

    def test_special_term_waits_when_semester_2_dates_are_unknown(self):
        self.assertEqual(self.current(["2030;2", "2030;S"], "2031-07-01"), "2030;2")


class Names(unittest.TestCase):
    def test_labels(self):
        self.assertEqual(semesters.label("2026", "2"), "AY2026 Semester 2")
        self.assertEqual(semesters.label("2026", "T"), "AY2026 Special Term")
        self.assertEqual(semesters.short_label("2026", "2"), "AY2026 S2")
        self.assertEqual(semesters.short_label("2026", "S"), "AY2026 Special Term")

    def test_the_committed_current_semester_has_courses(self):
        code = json.loads((semesters.API_DIR / "current-semester.json").read_text())["code"]
        self.assertIn(code, semesters.published())


if __name__ == "__main__":
    unittest.main()
