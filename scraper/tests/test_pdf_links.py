"""Tests for finding the PDFs NTU lists (portal.py, programme_au.py)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import portal  # noqa: E402
import programme_au as pa  # noqa: E402

PAGE = """
<a href="/media/handbook-ay2027-28.pdf">Handbook AY2027-28</a>
<a href="/media/docs/au_ay26.pdf?sfvrsn=1&amp;x=2">AU Requirements for Year 1 Students Admitted in AY2026-27</a>
<a href="https://www.ntu.edu.sg/media/docs/au_ay27.pdf"><span>AU Requirements for
 Year 1 Students&nbsp;Admitted in AY2027-28</span></a>
"""


class AuRequirementsLinkTests(unittest.TestCase):
    def test_finds_each_intake_by_its_link_text(self):
        with mock.patch.object(portal, "_fetch", return_value=PAGE):
            self.assertEqual(
                portal.fetch_au_requirements_urls(),
                {
                    2026: "https://www.ntu.edu.sg/media/docs/au_ay26.pdf?sfvrsn=1&x=2",
                    2027: "https://www.ntu.edu.sg/media/docs/au_ay27.pdf",
                },
            )

    def test_reads_the_newest_intake(self):
        with (
            mock.patch.object(portal, "_fetch", return_value=PAGE),
            mock.patch.object(portal, "fetch_bytes", side_effect=lambda url: url.encode()),
        ):
            self.assertEqual(pa.fetch_listed()[0], 2027)

    def test_a_page_without_the_link_is_an_error(self):
        with mock.patch.object(portal, "_fetch", return_value="<h1>Maintenance</h1>"):
            with self.assertRaises(ValueError):
                portal.fetch_au_requirements_urls()


if __name__ == "__main__":
    unittest.main()
