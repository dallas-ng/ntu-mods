"""Run: python3 -m unittest test_check (from scraper/)"""

import copy
import json
import tempfile
import unittest
from pathlib import Path

import check

SEM = "2026;2"


def course(code: str, *programmes: str) -> dict:
    return {"code": code, "title": f"Course {code}", "au": "3.0", "searchKeys": list(programmes)}


def slot(index: str) -> dict:
    return {
        "key": index, "type": "LEC", "group": "LE", "day": 1, "time": "0930-1020",
        "venue": "LT1", "remarks": "", "duration": 2,
    }


def exam(code: str) -> dict:
    return {
        "date": "26 April 2027", "day": 1, "start_time": "9.00 am", "end_time": "11.00 am",
        "key": code, "name": "x", "duration": 4,
    }


def semester(n: int = 100) -> dict[str, dict]:
    """n courses, ten to a programme."""
    codes = [f"AA{i:04d}" for i in range(n)]
    return {
        "mdata": {c: course(c, f"P{i // 10};;1;F") for i, c in enumerate(codes)},
        "indexes": {c: {f"{i:05d}": [slot(f"{i:05d}")]} for i, c in enumerate(codes)},
        "exams": {c: exam(c) for c in codes},
    }


def without(data: dict[str, dict], codes: set[str]) -> dict[str, dict]:
    return {k: {c: v for c, v in part.items() if c not in codes} for k, part in data.items()}


def run(new: dict[str, dict], live: dict[str, dict] | None, **kw) -> tuple[list[str], list[str]]:
    return check.check(new["mdata"], new["indexes"], new["exams"], live, SEM, **kw)


class Check(unittest.TestCase):
    def setUp(self):
        self.live = semester()

    def assert_blocked(self, new, words, **kw):
        problems, _ = run(new, self.live, **kw)
        self.assertTrue(any(words in p for p in problems), problems)

    def test_unchanged_data_passes(self):
        self.assertEqual(run(copy.deepcopy(self.live), self.live)[0], [])

    def test_blocks_empty_courses_and_indexes(self):
        self.assert_blocked({"mdata": {}, "indexes": {}, "exams": self.live["exams"]}, "mdata: empty")
        self.assert_blocked({**self.live, "indexes": {}}, "indexes: empty")

    def test_blocks_a_first_publish_with_nothing_in_it(self):
        self.assertIn("mdata: empty", run({"mdata": {}, "indexes": {}, "exams": {}}, None)[0])

    def test_empty_data_is_never_accepted(self):
        self.assert_blocked({"mdata": {}, "indexes": {}, "exams": {}}, "mdata: empty", accept_drop=True)

    def test_an_exams_only_run_ignores_courses(self):
        new = {"mdata": {}, "indexes": {}, "exams": self.live["exams"]}
        self.assertEqual(run(new, self.live, scope="exams")[0], [])

    def test_blocks_exams_vanishing(self):
        self.assert_blocked({**self.live, "exams": {}}, "exams: new total 0")

    def test_blocks_a_fifth_of_courses_missing(self):
        codes = {f"AA{i:04d}" for i in range(0, 100, 4)}
        self.assert_blocked(without(self.live, codes), "mdata: new total 75")

    def test_warns_when_a_twentieth_is_missing(self):
        codes = {f"AA{i:04d}" for i in range(0, 80, 10)}
        problems, notes = run(without(self.live, codes), self.live)
        self.assertEqual(problems, [])
        self.assertTrue(any(n.startswith("WARNING mdata: 8 fewer") for n in notes), notes)

    def test_blocks_a_programme_losing_every_course(self):
        codes = {f"AA{i:04d}" for i in range(10)}
        self.assert_blocked(without(self.live, codes), "1 programmes lost every course")

    def test_a_tiny_programme_closing_is_a_warning(self):
        self.live["mdata"]["AA0000"]["searchKeys"].append("TINY;;1;F")
        problems, notes = run(semester(), self.live)
        self.assertEqual(problems, [])
        self.assertTrue(any("small programmes" in n for n in notes), notes)

    def test_a_person_can_accept_a_real_drop(self):
        codes = {f"AA{i:04d}" for i in range(30)}
        problems, notes = run(without(self.live, codes), self.live, accept_drop=True)
        self.assertEqual(problems, [])
        self.assertTrue(any("below 80%" in n for n in notes), notes)

    def test_blocks_exams_for_other_courses(self):
        exams = {c: exam(c) for c in (f"X{c}" if i % 4 == 0 else c for i, c in enumerate(self.live["exams"]))}
        self.assert_blocked({**self.live, "exams": exams}, "25 of 100 are for courses not in this semester")
        self.assert_blocked({"mdata": {}, "indexes": {}, "exams": exams}, "25 of 100", scope="exams")

    def test_a_few_exams_for_other_courses_are_a_note(self):
        new = {**self.live, "exams": {**self.live["exams"], "ZZ9999": exam("ZZ9999")}}
        problems, notes = run(new, self.live)
        self.assertEqual(problems, [])
        self.assertTrue(any(n.startswith("1 exams for courses not in mdata") for n in notes), notes)

    def test_blocks_a_record_in_the_wrong_format(self):
        for kind, change, words in (
            ("mdata", {"title": ""}, "mdata.AA0000.title: empty"),
            ("mdata", {"au": 3}, "mdata.AA0000.au: 3 is not string"),
            ("mdata", {"prerequisite": ["AA0001"]}, "mdata.AA0000.prerequisite[0]: 'AA0001' is not array"),
            ("mdata", {"credits": "3.0"}, "mdata.AA0000: unknown field credits"),
            ("mdata", {"code": "AA0001"}, "mdata AA0000: code='AA0001'"),
            ("exams", {"start_time": "9am"}, "exams.AA0000.start_time: '9am' does not look like"),
            ("exams", {"key": "AA0000*"}, "exams.AA0000.key: 'AA0000*' does not look like"),
            ("exams", {"day": 2}, "exams AA0000: day=2 != 1"),
        ):
            with self.subTest(words):
                new = copy.deepcopy(self.live)
                new[kind]["AA0000"].update(change)
                self.assert_blocked(new, words)

    def test_blocks_a_class_that_does_not_add_up(self):
        for change, words in (
            ({"time": "0930"}, "indexes.AA0000.00000[0].time: '0930' does not look like"),
            ({"day": 8}, "indexes.AA0000.00000[0].day: 8 is out of range"),
            ({"key": "1"}, "indexes AA0000/00000: key='1'"),
            ({"time": "1020-0930"}, "indexes AA0000/00000: time 1020-0930 out of range"),
            ({"duration": 3}, "indexes AA0000/00000: duration 3 != ceil(50/30)"),
        ):
            with self.subTest(words):
                new = copy.deepcopy(self.live)
                new["indexes"]["AA0000"]["00000"][0].update(change)
                self.assert_blocked(new, words)

    def test_a_day_that_is_not_a_number_is_a_problem(self):
        self.live["indexes"]["AA0000"]["00000"][0]["day"] = None
        self.assertTrue(any("day=None" in p for p in run(self.live, None)[0]))


class Committed(unittest.TestCase):
    def test_the_repo_data_passes(self):
        self.assertTrue(check.check_committed())

    def test_an_emptied_or_broken_file_fails(self):
        real = check.REPO_ROOT / "src" / "data"
        for content in ("{}", '{"AA0000": {}}', "<html>"):
            with self.subTest(content), tempfile.TemporaryDirectory() as tmp:
                data = Path(tmp) / "src" / "data"
                (data / "api" / "metadata").mkdir(parents=True)
                (data / "api" / "metadata" / "2026_2.json").write_text(content)
                for path in [*real.iterdir(), *(real / "api").iterdir()]:
                    copy_at = data / path.relative_to(real)
                    if not copy_at.exists():
                        copy_at.symlink_to(path)
                self.assertFalse(check.check_committed(Path(tmp)))


if __name__ == "__main__":
    unittest.main()
