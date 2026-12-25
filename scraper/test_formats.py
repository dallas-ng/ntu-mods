"""Run: python3 -m unittest test_formats (from scraper/)"""

import unittest

import formats

NUMBER = {"type": "number", "minimum": 0, "maximum": 7}


def wrong(schema: dict, value: object) -> list[str]:
    return list(formats._compile(schema)(value, "x"))


class Formats(unittest.TestCase):
    def test_types_are_exact(self):
        self.assertEqual(wrong(NUMBER, 3), [])
        self.assertEqual(wrong(NUMBER, True), ["x: True is not number"])
        self.assertEqual(wrong(NUMBER, "3"), ["x: '3' is not number"])
        self.assertEqual(wrong({"type": "integer"}, 3.5), ["x: 3.5 is not integer"])
        self.assertEqual(wrong({"type": ["integer", "null"]}, None), [])

    def test_ranges(self):
        self.assertEqual(wrong(NUMBER, 8), ["x: 8 is out of range"])
        self.assertEqual(wrong(NUMBER, float("nan")), ["x: nan is out of range"])

    def test_a_pattern_does_not_allow_a_line_break_at_the_end(self):
        code = {"type": "string", "pattern": "^[A-Z0-9]+$"}
        self.assertEqual(wrong(code, "SC1003"), [])
        self.assertEqual(len(wrong(code, "SC1003\n")), 1)
        self.assertEqual(wrong({"type": "string", "pattern": "^https://"}, "https://ntu.edu.sg/a"), [])

    def test_fields(self):
        schema = {
            "type": "object",
            "required": ["a"],
            "additionalProperties": False,
            "properties": {"a": {"type": "string"}, "b": {"type": "array", "items": NUMBER}},
        }
        self.assertEqual(wrong(schema, {"a": "", "b": [1]}), [])
        self.assertEqual(wrong(schema, {"b": [1, 9], "c": 1}), ["x: missing a", "x.b[1]: 9 is out of range", "x: unknown field c"])

    def test_a_rule_it_cannot_check_is_refused(self):
        with self.assertRaisesRegex(ValueError, "maxLength"):
            wrong({"type": "string", "maxLength": 3}, "x")
        with self.assertRaisesRegex(ValueError, "put the rule in the definition"):
            wrong({"$ref": "#/$defs/IsoDate", "minLength": 3}, "x")

    def test_every_format_is_readable(self):
        for schema in [*formats.FORMATS["files"].values(), *formats.FORMATS["$defs"].values()]:
            formats._compile(schema)


if __name__ == "__main__":
    unittest.main()
