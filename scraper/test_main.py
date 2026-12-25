"""Run: python3 -m unittest test_main (from scraper/)"""

import argparse
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

import requests

import main


class LoadPullsFirst(unittest.TestCase):
    def test_pulls_d1_once_before_the_first_load(self):
        main.pull_d1.cache_clear()
        with mock.patch.object(main.subprocess, "run") as run:
            main.run_load("2026;1", None, False, False)
            main.run_load("2026;2", None, False, False)
        commands = [call.args[0][:2] for call in run.call_args_list]
        load = ["node", "scripts/db/load-semester.mjs"]
        self.assertEqual(commands, [["pnpm", "db:pull"], load, load])


class Results(unittest.TestCase):
    def run_all(self, outcomes):
        with (
            mock.patch.object(main, "process", side_effect=outcomes),
            mock.patch("traceback.print_exc"),
        ):
            return main.process_all([f"20{i};1" for i in range(20, 20 + len(outcomes))], argparse.Namespace(upsync=False))

    def test_one_failure_does_not_stop_the_others(self):
        results = self.run_all([ValueError("odd page"), ("ok", ""), main.portal.PortalError("404")])
        self.assertEqual([r["status"] for r in results], ["error", "ok", "ntu-down"])
        self.assertEqual(main.exit_code(results), 1)

    def test_exit_codes(self):
        self.assertEqual(main.exit_code(self.run_all([("ok", ""), ("empty", "")])), 0)
        self.assertEqual(main.exit_code(self.run_all([("ok", ""), requests.ConnectionError("no route")])), main.NTU_DOWN)
        self.assertEqual(main.exit_code(self.run_all([("blocked", "x"), requests.ConnectionError("no route")])), 1)
        self.assertEqual(main.exit_code([]), 0)


class Process(unittest.TestCase):
    """process() with NTU replaced by fixed data and a throwaway src/data/api."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.api = Path(tmp.name) / "api"
        (self.api / "metadata").mkdir(parents=True)
        self.problems = []
        for target, name, value in (
            (main, "API_DIR", self.api),
            (main, "DATA_DIR", Path(tmp.name) / "data"),
            (main, "scrape_exams", mock.Mock(return_value=None)),
            (main, "run_upsync", mock.Mock()),
            (main.convert, "to_indexes", mock.Mock(return_value={})),
            (main.check, "check_semester", lambda *a: self.problems),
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
            mock.patch.object(main, "scrape_courses", return_value=({}, {})),
            mock.patch.object(main.convert, "to_mdata", return_value=mdata),
        ):
            return main.process("2026;S", self.args)

    def test_passing_data_is_synced(self):
        self.assertEqual(self.process({"SC1005": {}})[0], "ok")
        main.run_upsync.assert_called_once()

    def test_failing_data_is_never_synced(self):
        self.problems = ["mdata: 400 fewer than live"]
        self.assertEqual(self.process({"SC1005": {}}), ("blocked", "mdata: 400 fewer than live"))
        main.run_upsync.assert_not_called()

    def test_a_semester_ntu_has_not_filled_yet_is_not_a_failure(self):
        self.assertEqual(self.process({})[0], "empty")
        main.run_upsync.assert_not_called()

    def test_a_published_semester_that_turns_empty_is_blocked(self):
        (self.api / "metadata" / "2026_S.json").write_text(json.dumps({"SC1005": {}}))
        self.problems = ["mdata: empty"]
        self.assertEqual(self.process({})[0], "blocked")
        main.run_upsync.assert_not_called()

    def test_a_blocked_semester_leaves_its_committed_exam_csv_alone(self):
        csv = self.api / "exams-2026-2027-s2.csv"
        for status, left in (("blocked", "committed"), ("ok", "new")):
            csv.write_text("committed")

            def fake_process(acadsem, a, status=status):
                csv.write_text("new")
                return status, ""

            with (
                mock.patch.object(main, "exam_csv_path", return_value=csv),
                mock.patch.object(main, "process", fake_process),
            ):
                main.process_all(["2026;2"], self.args)
            self.assertEqual(csv.read_text(), left)

    def test_current_semester_file_follows_the_calendar(self):
        for key in ("2026_2", "2026_S"):
            (self.api / "metadata" / f"{key}.json").write_text('{"SC1005": {}}')
        dates = {"2026;2": {"revisionAndExams": {"end": "2027-05-07"}}}
        (self.api / "calendar.json").write_text(json.dumps({"2026": {"semesters": dates}}))
        path = self.api / "current-semester.json"
        for today, code in ((date(2027, 5, 7), "2026;2"), (date(2027, 5, 8), "2026;S")):
            with mock.patch.object(main.semesters, "today_sgt", return_value=today):
                main.update_current_semester(dry_run=False)
            self.assertEqual(path.read_text(), f'{{"code":"{code}"}}\n')


if __name__ == "__main__":
    unittest.main()
