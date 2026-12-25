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


if __name__ == "__main__":
    unittest.main()
