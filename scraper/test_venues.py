"""Checks for venues.py (no network)."""

import copy
import unittest
from collections import Counter
from unittest import mock

import venues


def campus(rooms=100):
    return {
        "buildings": [
            {"id": i, "rings": [[0, 0, 1, 1]], "levels": [1], "slots": 3, "indoor": True}
            for i in range(20)
        ],
        "venues": {
            f"R{i}": {"poi": i, "code": f"C{i}", "name": f"Room {i}", "x": 0, "y": 0, "how": "exact", "slots": 5}
            for i in range(rooms)
        },
        "landmarks": [{"id": i} for i in range(20)],
    }


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.old = campus()
        self.new = copy.deepcopy(self.old)
        self.counts = Counter(self.old["venues"].keys())

    def problems(self, fbs_rooms=230):
        return venues.check(self.old, self.new, self.counts, fbs_rooms)

    def test_the_same_map_passes(self):
        self.assertEqual(self.problems(), [])

    def test_blocks_an_error_page_and_missing_buildings(self):
        self.new["buildings"] = self.new["buildings"][:10]
        self.assertEqual(
            self.problems(fbs_rooms=2),
            [
                "NTU's location list has only 2 rooms",
                "buildings dropped from 20 to 10",
                "buildings with floor plans dropped from 20 to 10",
            ],
        )

    def test_blocks_many_lost_or_moved_venues_but_not_a_few(self):
        for i in range(5):
            del self.new["venues"][f"R{i}"]
            self.new["venues"][f"R{i + 10}"]["x"] = 500
        self.assertEqual(self.problems(), [])
        del self.new["venues"]["R5"]
        self.new["venues"]["R15"]["x"] = 500
        lost, moved = self.problems()
        self.assertTrue(lost.startswith("6 of 100 venues lost their place: R0"))
        self.assertTrue(moved.startswith("6 of 100 venues moved more than 200 m"))

    def test_a_venue_ntu_no_longer_uses_is_not_lost(self):
        for i in range(50):
            del self.new["venues"][f"R{i}"]
            del self.counts[f"R{i}"]
        self.assertEqual(self.problems(), [])


class ResolveTests(unittest.TestCase):
    def setUp(self):
        self.idx = venues.Index([
            {"poiId": 1, "kind": "room", "title": "Seminar Room 1 (NEC)"},
            {"poiId": 3, "kind": "room", "title": "Seminar Room 1 (Plaza)"},
        ])

    def resolve(self, hits, before):
        with mock.patch.object(venues, "search", return_value=[{"poiId": i} for i in hits]):
            poi, how = venues.resolve("NH SR1", {}, {}, self.idx, before)
        return poi and poi["poiId"], how

    def test_a_guess_keeps_its_place_while_mazemap_has_it(self):
        self.assertEqual(self.resolve([3], {"NH SR1": {"how": "fuzzy", "poi": 1}}), (1, "fuzzy"))
        self.assertEqual(self.resolve([3], {"NH SR1": {"how": "fuzzy", "poi": 99}}), (3, "fuzzy"))

    def test_a_new_venue_takes_the_first_search_result_or_none(self):
        self.assertEqual(self.resolve([3, 1], {}), (3, "fuzzy"))
        self.assertEqual(self.resolve([], {}), (None, "none"))


class ChangeTests(unittest.TestCase):
    def test_class_counts_alone_are_not_a_change(self):
        old, new = campus(), campus()
        new["venues"]["R1"]["slots"] = new["buildings"][0]["slots"] = 99
        self.assertEqual(venues.without_slots(old), venues.without_slots(new))
        new["venues"]["R1"]["x"] = 1
        self.assertNotEqual(venues.without_slots(old), venues.without_slots(new))

    def test_routes_get_a_new_version_only_when_a_path_can_change(self):
        floor = {"outline": [], "halls": [], "stairs": [[1]], "lifts": [], "rooms": [{"i": 1}]}
        chunks = {1: {"id": 1, "floors": {"1": floor}}}
        version = venues.route_version(campus(), chunks)
        floor["rooms"] = []
        self.assertEqual(venues.route_version(campus(rooms=3), chunks), version)
        floor["stairs"] = []
        self.assertNotEqual(venues.route_version(campus(), chunks), version)

    def test_describes_what_moved(self):
        old, new = campus(rooms=2), campus(rooms=3)
        del new["venues"]["R0"]
        new["venues"]["R1"] |= {"poi": 9, "x": 30, "y": 40, "how": "fuzzy"}
        text = venues.describe_changes(old, new, [(4, "UGLAB")], 2)
        for line in (
            "- `R2`: Room 2",
            "- `R1`: Room 1 to Room 1 (a guess), 50 m",
            "- `R0`",
            "- `UGLAB`: 4",
        ):
            self.assertIn(line + "\n", text)


if __name__ == "__main__":
    unittest.main()
