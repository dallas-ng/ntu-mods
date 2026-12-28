"""Run: python3 -m unittest test_check (from scraper/)"""

import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import check

SEM = "2026;2"


def course(code: str, *programmes: str) -> dict:
    return {"code": code, "title": f"Course {code}", "au": 3, "searchKeys": list(programmes)}


def slot(index: str, day: int = 1) -> dict:
    return {
        "key": index, "type": "LEC", "group": "LE", "day": day, "time": "0930-1020",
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
        "indexes": {c: {f"{i:05d}": [slot(f"{i:05d}", i % 5 + 1)]} for i, c in enumerate(codes)},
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
        self.assert_blocked({**self.live, "exams": {}}, "exams: empty", accept_drop=True)
        self.assert_blocked({"mdata": {}, "indexes": {}, "exams": {}}, "exams: empty", scope="exams", accept_drop=True)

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
            ("mdata", {"au": "3.0"}, "mdata.AA0000.au: '3.0' is not number"),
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


    def test_blocks_courses_without_an_index(self):
        new = semester(200)
        for i in range(21):
            del new["indexes"][f"AA{i:04d}"]
        problems, _ = run(new, None)
        self.assertIn("indexes: 21 of 200 courses have no index", problems)

    def test_blocks_classes_missing_time_day_or_type(self):
        for field, value in (("time", ""), ("day", 0), ("type", "")):
            with self.subTest(field):
                new = copy.deepcopy(self.live)
                for i in range(11):
                    new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0][field] = value
                problems, _ = run(new, None)
                self.assertIn(f"indexes: 11 of 100 classes have no {field}", problems)

    def test_blocks_a_weekday_with_more_than_60_percent_of_classes(self):
        new = copy.deepcopy(self.live)
        for i in range(100):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["day"] = 1 if i < 61 else 2
        problems, _ = run(new, None)
        self.assertIn("indexes: 61 of 100 classes are on day 1", problems)

    def test_a_share_just_under_the_limit_does_not_block(self):
        new = semester(200)
        for i in range(20):
            del new["indexes"][f"AA{i:04d}"]
        self.assertEqual(run(new, None)[0], [])

        new = copy.deepcopy(self.live)
        for i in range(10):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["time"] = ""
        self.assertEqual(run(new, None)[0], [])

        new = copy.deepcopy(self.live)
        for i in range(100):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["day"] = 1 if i < 60 else 2
        self.assertEqual(run(new, None)[0], [])

    def test_a_small_special_term_on_one_day_passes(self):
        new = semester(5)
        for by_index in new["indexes"].values():
            for slots in by_index.values():
                for s in slots:
                    s["day"] = 1
        self.assertEqual(run(new, None)[0], [])

    def test_blocks_a_drop_in_total_indexes(self):
        live = semester()
        for i, c in enumerate(live["indexes"]):
            day = i % 5 + 1
            live["indexes"][c][f"{i:05d}"] = [slot(f"{i:05d}", day)] * 5
            live["indexes"][c]["99999"] = [slot("99999", day)]
        new = copy.deepcopy(live)
        for i in range(41):
            del new["indexes"][f"AA{i:04d}"]["99999"]
        problems, notes = run(new, live)
        self.assertTrue(any("indexes: new total 159 is below 80% of live 200" in p for p in problems), problems)
        self.assertFalse(any("indexes classes: new total" in p for p in problems), problems)
        self.assertTrue(any(n.startswith("WARNING indexes classes: 41 fewer") for n in notes), notes)

    def test_blocks_a_drop_in_total_classes(self):
        live = semester()
        for i, c in enumerate(live["indexes"]):
            day = i % 5 + 1
            live["indexes"][c][f"{i:05d}"] = [slot(f"{i:05d}", day)] * 5
        new = copy.deepcopy(live)
        for by_index in new["indexes"].values():
            for slots in by_index.values():
                del slots[3:]
        problems, _ = run(new, live)
        self.assertTrue(any("indexes classes: new total 300 is below 80% of live 500" in p for p in problems), problems)
        self.assertFalse(any(p.startswith("indexes: new total") for p in problems), problems)

    def test_a_small_drop_in_indexes_is_a_warning_note(self):
        live = semester()
        for i, c in enumerate(live["indexes"]):
            live["indexes"][c]["99999"] = [slot("99999", i % 5 + 1)]
        new = copy.deepcopy(live)
        for i in range(11):
            del new["indexes"][f"AA{i:04d}"]["99999"]
        problems, notes = run(new, live)
        self.assertEqual(problems, [])
        self.assertTrue(any(n.startswith("WARNING indexes: 11 fewer than live (200 -> 189)") for n in notes), notes)

    def test_blocks_surviving_courses_losing_a_field(self):
        for field, value in (("description", "x"), ("gradeType", "x"), ("prerequisite", [["AB1000"]])):
            with self.subTest(field):
                live = semester()
                for m in live["mdata"].values():
                    m[field] = value
                new = copy.deepcopy(live)
                for i in range(5):
                    del new["mdata"][f"AA{i:04d}"][field]
                problems, notes = run(new, live)
                self.assertEqual(problems, [])
                self.assertTrue(any(f"mdata: 5 surviving courses lost {field}" in n for n in notes), notes)
                del new["mdata"]["AA0005"][field]
                problems, _ = run(new, live)
                self.assertTrue(any(f"mdata: 6/100 surviving courses lost {field}" in p for p in problems), problems)

    def test_blocks_surviving_indexes_losing_a_field(self):
        for by_index in self.live["indexes"].values():
            for slots in by_index.values():
                slots[0]["remarks"] = "Teaching Wk2-13"
        for field, value in (("venue", ""), ("time", ""), ("day", 0), ("type", ""), ("remarks", "")):
            with self.subTest(field):
                new = copy.deepcopy(self.live)
                for i in range(6):
                    new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0][field] = value
                problems, _ = run(new, self.live)
                self.assertTrue(any(f"indexes: 6/100 surviving indexes lost {field}" in p for p in problems), problems)

    def test_a_few_indexes_losing_a_field_is_a_note(self):
        new = copy.deepcopy(self.live)
        for i in range(5):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["venue"] = ""
        problems, notes = run(new, self.live)
        self.assertEqual(problems, [])
        self.assertTrue(any("indexes: 5 surviving indexes lost venue" in n for n in notes), notes)

    def test_blocks_timetable_changing_in_more_than_half_of_indexes(self):
        new = copy.deepcopy(self.live)
        for i in range(51):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["time"] = "1000-1050"
        problems, _ = run(new, self.live)
        self.assertTrue(
            any("51/100 surviving indexes changed day/time: looks like a parsing failure" in p for p in problems), problems
        )

    def test_timetable_changing_in_half_of_indexes_does_not_block(self):
        new = copy.deepcopy(self.live)
        for i in range(50):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["time"] = "1000-1050"
        problems, _ = run(new, self.live)
        self.assertEqual(problems, [])

    def test_notes_indexes_and_classes_totals(self):
        _, notes = run(copy.deepcopy(self.live), self.live)
        self.assertTrue(
            any(n.startswith("indexes: live 100 -> new 100 | classes live 100 -> new 100") for n in notes), notes
        )

    def test_accept_drop_turns_the_new_checks_into_notes(self):
        cases = []
        live = semester(200)
        new = copy.deepcopy(live)
        for i in range(21):
            del new["indexes"][f"AA{i:04d}"]
        cases.append((new, live, "indexes: 21 of 200 courses have no index"))

        new = copy.deepcopy(self.live)
        for i in range(100):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["day"] = 1 if i < 61 else 2
        cases.append((new, None, "indexes: 61 of 100 classes are on day 1"))

        live = semester()
        for i, c in enumerate(live["indexes"]):
            live["indexes"][c][f"{i:05d}"] = [slot(f"{i:05d}", i % 5 + 1)] * 5
        new = copy.deepcopy(live)
        for by_index in new["indexes"].values():
            for slots in by_index.values():
                del slots[3:]
        cases.append((new, live, "indexes classes: new total 300 is below 80% of live 500"))

        new = copy.deepcopy(self.live)
        for i in range(6):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["venue"] = ""
        cases.append((new, self.live, "indexes: 6/100 surviving indexes lost venue"))

        new = copy.deepcopy(self.live)
        for i in range(51):
            new["indexes"][f"AA{i:04d}"][f"{i:05d}"][0]["time"] = "1000-1050"
        cases.append((new, self.live, "51/100 surviving indexes changed day/time"))

        for new, live, words in cases:
            with self.subTest(words):
                problems, notes = run(new, live, accept_drop=True)
                self.assertEqual(problems, [])
                self.assertTrue(any(words in n for n in notes), notes)


class Scope(unittest.TestCase):
    def test_files_an_earlier_run_left_behind_are_not_read(self):
        live = semester()
        old = {"mdata": {"AA0000": {"au": "3.0"}}, "indexes": {}, "exams": {"AA0000": {}}}
        names = {"mdata": ("03_mdata", "metadata"), "indexes": ("04_indexes", "indexes"), "exams": ("05_exams", "exams")}
        for scope, scraped in (("exams", {"exams"}), ("courses", {"mdata", "indexes"})):
            with self.subTest(scope), tempfile.TemporaryDirectory() as tmp:
                data, api = Path(tmp) / "data", Path(tmp) / "api"
                data.mkdir()
                for kind, (name, folder) in names.items():
                    (api / folder).mkdir(parents=True)
                    (api / folder / "2026_2.json").write_text(json.dumps(live[kind]))
                    (data / f"{name}_2026_2.json").write_text(json.dumps((live if kind in scraped else old)[kind]))
                with mock.patch.object(check, "DATA_DIR", data), mock.patch.object(check, "API_DIR", api):
                    self.assertEqual(check.check_semester("2026;2", scope), [])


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
