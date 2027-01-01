"""Run: python3 -m unittest test_portal (from scraper/)

The fixtures are real NTU replies: two programmes' pages, the same pages for a
programme without courses, and the web server's error page. NTU also answers a
request it cannot serve with status 200 and an empty body.
"""

import unittest
from pathlib import Path
from unittest import mock

import portal

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SEM = "2026;2"


def fixture(name: str) -> str:
    return (FIXTURES / f"{name}.html").read_text()


ERROR_PAGE = fixture("not_found")


class RealPages(unittest.TestCase):
    def test_pages_with_courses_are_real(self):
        self.assertTrue(portal.is_schedule_page(fixture("schedule"), SEM))
        self.assertTrue(portal.is_content_page(fixture("content"), SEM))

    def test_a_heading_may_name_the_programme_before_the_semester(self):
        html = "<html><B><FONT SIZE=2>Minor in Art History 2026 Semester 2</FONT></B></html>"
        self.assertTrue(portal.is_content_page(html, SEM))

    def test_pages_for_a_programme_without_courses_are_real(self):
        self.assertTrue(portal.is_schedule_page(fixture("schedule_empty"), SEM))
        self.assertTrue(portal.is_content_page(fixture("content_empty"), SEM))

    def test_error_and_blank_pages_are_not(self):
        for html in (ERROR_PAGE, ""):
            self.assertFalse(portal.is_schedule_page(html, SEM))
            self.assertFalse(portal.is_content_page(html, SEM))

    def test_a_page_for_another_semester_is_not(self):
        self.assertFalse(portal.is_schedule_page(fixture("schedule"), "2026;1"))
        self.assertFalse(portal.is_content_page(fixture("content"), "2026;1"))

    def test_a_page_cut_off_half_way_is_not(self):
        self.assertFalse(portal.is_schedule_page(fixture("schedule")[:900], SEM))
        self.assertFalse(portal.is_content_page(fixture("content")[:900], SEM))

    def test_fixtures_still_parse(self):
        self.assertEqual([c["course_code"] for c in portal.parse_schedule_html(fixture("schedule"))], ["HW0001", "SP0061"])
        self.assertEqual([c["course_code"] for c in portal.parse_content_html(fixture("content"))], ["HW0001", "SP0061"])

    def test_a_continuation_row_for_an_empty_label_does_not_fail(self):
        html = """
        <table>
          <tr><td>HW0001</td><td>Course Title</td><td>AU</td></tr>
          <tr><td>Prerequisite:</td><td></td></tr>
          <tr><td></td><td>None</td></tr>
        </table>
        """
        courses = portal.parse_content_html(html)
        self.assertEqual(courses[0]["fields"]["Prerequisite"], "None")


class ExamPages(unittest.TestCase):
    def test_fixtures_are_real(self):
        self.assertTrue(portal.is_exam_plans_page(fixture("exam_plans")))
        self.assertTrue(portal.is_exam_page(fixture("exam_detail"), SEM))

    def test_error_blank_and_cut_off_pages_are_not(self):
        for html in (ERROR_PAGE, "", fixture("exam_plans")[: len(fixture("exam_plans")) // 2], fixture("exam_detail")[: len(fixture("exam_detail")) // 2]):
            self.assertFalse(portal.is_exam_plans_page(html))
            self.assertFalse(portal.is_exam_page(html, SEM))

    def test_a_page_for_another_semester_is_not(self):
        self.assertFalse(portal.is_exam_page(fixture("exam_detail"), "2026;1"))

    def test_fixtures_still_parse(self):
        with mock.patch.object(portal, "_fetch", return_value=fixture("exam_plans")):
            plans = portal.fetch_exam_plans()
        self.assertEqual(plans, {"AY2026-27 SEM 1": 115, "AY2026-27 SEM 2": 116})
        with mock.patch.object(portal, "_fetch", return_value=fixture("exam_detail")):
            rows = portal.fetch_exam_timetable(SEM, plan_no=116)
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0], ["3 May 2026", "Sunday", "5.00 pm", "HP3805", "MANAGING ORGANISATIONAL BEHAVIOR", "2 hr 30 min"])

    def test_a_real_list_page_without_the_semester_returns_none(self):
        with mock.patch.object(portal, "_fetch", return_value=fixture("exam_plans")) as fetch:
            self.assertIsNone(portal.fetch_exam_timetable("2027;1"))
        self.assertEqual(fetch.call_count, 1)


class Retries(unittest.TestCase):
    def fetch(self, pages: list[str]):
        with (
            mock.patch.object(portal, "_fetch", side_effect=pages) as fetch,
            mock.patch.object(portal.time, "sleep"),
        ):
            return portal.fetch_schedule(SEM, "ACC;;1;F"), fetch.call_count

    def test_a_passing_error_page_is_asked_again(self):
        courses, calls = self.fetch([ERROR_PAGE, fixture("schedule")])
        self.assertEqual((len(courses), calls), (2, 2))

    def test_a_lasting_error_page_stops_the_scrape(self):
        with self.assertRaisesRegex(portal.PortalError, "error page 3 times"):
            self.fetch([ERROR_PAGE] * 3)

    def test_exam_pages_are_asked_again_after_an_error_page(self):
        with mock.patch.object(portal.time, "sleep"):
            with mock.patch.object(portal, "_fetch", side_effect=[ERROR_PAGE, fixture("exam_plans")]) as fetch:
                plans = portal.fetch_exam_plans()
            self.assertEqual((plans["AY2026-27 SEM 2"], fetch.call_count), (116, 2))
            with mock.patch.object(portal, "_fetch", side_effect=[ERROR_PAGE, fixture("exam_detail")]) as fetch:
                rows = portal.fetch_exam_timetable(SEM, plan_no=116)
            self.assertEqual((len(rows), fetch.call_count), (3, 2))

    def test_a_lasting_exam_error_page_stops_the_scrape(self):
        calls = (
            portal.fetch_exam_plans,
            lambda: portal.fetch_exam_timetable(SEM, plan_no=116),
        )
        for call in calls:
            with self.subTest(call=call), mock.patch.object(portal, "_fetch", return_value=ERROR_PAGE), mock.patch.object(portal.time, "sleep"):
                with self.assertRaisesRegex(portal.PortalError, "error page 3 times"):
                    call()


if __name__ == "__main__":
    unittest.main()
