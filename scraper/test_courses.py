"""Run: python3 -m unittest test_courses (from scraper/)"""

import argparse
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

import requests

import courses


class Results(unittest.TestCase):
    def run_all(self, outcomes):
        with (
            mock.patch.object(courses, "process", side_effect=outcomes),
            mock.patch("traceback.print_exc"),
        ):
            return courses.process_all([f"20{i};1" for i in range(20, 20 + len(outcomes))], argparse.Namespace(upsync=False))

    def test_one_failure_does_not_stop_the_others(self):
        results = self.run_all([ValueError("odd page"), ("ok", ""), courses.portal.PortalError("404")])
        self.assertEqual([r["status"] for r in results], ["error", "ok", "ntu-down"])
        self.assertEqual(courses.exit_code(results), 1)

    def test_exit_codes(self):
        self.assertEqual(courses.exit_code(self.run_all([("ok", ""), ("empty", "")])), 0)
        self.assertEqual(courses.exit_code(self.run_all([("ok", ""), requests.ConnectionError("no route")])), courses.NTU_DOWN)
        self.assertEqual(courses.exit_code(self.run_all([("blocked", "x"), requests.ConnectionError("no route")])), 1)
        self.assertEqual(courses.exit_code(self.run_all([("exams-down", "x")])), courses.NTU_DOWN)
        self.assertEqual(courses.exit_code(self.run_all([("exams-down", "x"), requests.ConnectionError("no route")])), courses.NTU_DOWN)
        self.assertEqual(courses.exit_code(self.run_all([("exams-gone", "x")])), 1)
        self.assertEqual(courses.exit_code(self.run_all([("exams-down", "x"), ("exams-gone", "x")])), 1)
        self.assertEqual(courses.exit_code([]), 0)


class Process(unittest.TestCase):
    """process() with NTU replaced by fixed data and a throwaway src/data/api."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.api = Path(tmp.name) / "api"
        (self.api / "metadata").mkdir(parents=True)
        self.problems = []
        for target, name, value in (
            (courses, "API_DIR", self.api),
            (courses, "DATA_DIR", Path(tmp.name) / "data"),
            (courses, "EXAMS_DIR", Path(tmp.name) / "exams"),
            (courses, "scrape_exams", mock.Mock(return_value=(None, "ok", ""))),
            (courses, "run_upsync", mock.Mock()),
            (courses.convert, "to_indexes", mock.Mock(return_value={})),
            (courses.check, "check_semester", lambda *a: self.problems),
        ):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        self.args = argparse.Namespace(
            scope=None, workers=1, refetch=True, plan_no=None, accept_drop=False,
            force=False, load=False, upsync=True, dry_run=False,
        )

    def process(self, mdata):
        with (
            mock.patch.object(courses, "scrape_courses", return_value=({}, {})),
            mock.patch.object(courses.convert, "to_mdata", return_value=mdata),
        ):
            return courses.process("2026;S", self.args)

    def test_passing_data_is_synced(self):
        self.assertEqual(self.process({"SC1005": {}})[0], "ok")
        courses.run_upsync.assert_called_once()

    def test_failing_data_is_never_synced(self):
        self.problems = ["mdata: 400 fewer than live"]
        self.assertEqual(self.process({"SC1005": {}}), ("blocked", "mdata: 400 fewer than live"))
        courses.run_upsync.assert_not_called()

    def test_a_semester_ntu_has_not_filled_yet_is_not_a_failure(self):
        self.assertEqual(self.process({})[0], "empty")
        courses.run_upsync.assert_not_called()

    def test_a_published_semester_that_turns_empty_is_blocked(self):
        (self.api / "metadata" / "2026_S.json").write_text(json.dumps({"SC1005": {}}))
        self.problems = ["mdata: empty"]
        self.assertEqual(self.process({})[0], "blocked")
        courses.run_upsync.assert_not_called()

    def test_exam_portal_down_still_publishes_courses(self):
        for error in (courses.portal.PortalError("error page"), requests.ConnectionError("no route")):
            with self.subTest(error=type(error).__name__):
                courses.run_upsync.reset_mock()
                with mock.patch.object(courses, "scrape_exams", side_effect=error):
                    status, detail = self.process({"SC1005": {}})
                self.assertEqual((status, detail), ("exams-down", f"exam timetable: {error}"))
                courses.run_upsync.assert_called_once()

    def test_exam_portal_down_keeps_existing_exams(self):
        path = courses.exam_csv_path("2026;S")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("Date,Day,Time,Course,Course Title,Duration\n26 April 2027,Monday,9.00 am,AC2302,COMPANY LAW,2 hr 30 min\n")
        with mock.patch.object(courses, "scrape_exams", side_effect=requests.ConnectionError("no route")):
            status, detail = self.process({"SC1005": {}})
        self.assertEqual(status, "exams-down")
        exams = json.loads(courses.data_path("05_exams", "2026;S").read_text())
        self.assertIn("AC2302", exams)
        courses.run_upsync.assert_called_once()

    def test_exam_timetable_gone_still_publishes_courses(self):
        detail = "NTU no longer lists this exam timetable, so the last one is kept"
        with mock.patch.object(courses, "scrape_exams", return_value=(None, "exams-gone", detail)):
            status, got_detail = self.process({"SC1005": {}})
        self.assertEqual((status, got_detail), ("exams-gone", detail))
        courses.run_upsync.assert_called_once()

    def test_scope_exams_lets_the_exam_error_raise(self):
        self.args.scope = "exams"
        with mock.patch.object(courses, "scrape_exams", side_effect=courses.portal.PortalError("error page")):
            with self.assertRaises(courses.portal.PortalError):
                self.process({"SC1005": {}})
        courses.run_upsync.assert_not_called()

    def test_a_blocked_semester_leaves_its_committed_exam_csv_alone(self):
        csv = self.api / "exams-2026-2027-s2.csv"
        for status, left in (("blocked", "committed"), ("ok", "new"), ("exams-down", "committed"), ("exams-gone", "committed")):
            csv.write_text("committed")

            def fake_process(acadsem, a, status=status):
                csv.write_text("new")
                return status, ""

            with (
                mock.patch.object(courses, "exam_csv_path", return_value=csv),
                mock.patch.object(courses, "process", fake_process),
            ):
                courses.process_all(["2026;2"], self.args)
                self.assertEqual(csv.read_text(), left)
                self.args.dry_run = True
                csv.write_text("committed")
                courses.process_all(["2026;2"], self.args)
                self.args.dry_run = False
            self.assertEqual(csv.read_text(), "committed")

    def test_current_semester_file_follows_the_calendar(self):
        for key in ("2026_2", "2026_S"):
            (self.api / "metadata" / f"{key}.json").write_text('{"SC1005": {}}')
        dates = {"2026;2": {"revisionAndExams": {"end": "2027-05-07"}}}
        (self.api / "calendar.json").write_text(json.dumps({"2026": {"semesters": dates}}))
        path = self.api / "current-semester.json"
        for today, code in ((date(2027, 5, 7), "2026;2"), (date(2027, 5, 8), "2026;S")):
            with mock.patch.object(courses.semesters, "today_sgt", return_value=today):
                courses.update_current_semester(dry_run=False)
            self.assertEqual(path.read_text(), f'{{"code":"{code}"}}\n')


class ScrapeExams(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        patch = mock.patch.object(courses, "EXAMS_DIR", Path(tmp.name))
        patch.start()
        self.addCleanup(patch.stop)

    def test_cached_csv_without_refetch_is_normal(self):
        path = courses.exam_csv_path("2026;2")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("committed")
        with mock.patch.object(courses.portal, "fetch_exam_timetable") as fetch:
            self.assertEqual(courses.scrape_exams("2026;2", False, None), ("committed", "ok", ""))
        fetch.assert_not_called()

    def test_timetable_gone_keeps_existing_csv(self):
        path = courses.exam_csv_path("2026;2")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("committed")
        with mock.patch.object(courses.portal, "fetch_exam_timetable", return_value=None):
            self.assertEqual(
                courses.scrape_exams("2026;2", True, None),
                ("committed", "exams-gone", "NTU no longer lists this exam timetable, so the last one is kept"),
            )
        self.assertEqual(path.read_text(), "committed")

    def test_nothing_released_and_no_csv_is_normal(self):
        with mock.patch.object(courses.portal, "fetch_exam_timetable", return_value=None):
            self.assertEqual(courses.scrape_exams("2026;2", True, None), (None, "ok", ""))


if __name__ == "__main__":
    unittest.main()
