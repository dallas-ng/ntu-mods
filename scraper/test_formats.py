"""Run: python3 -m unittest test_formats (from scraper/)"""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import formats

NUMBER = {"type": "number", "minimum": 0, "maximum": 7}
NAMES = {"type": "array", "items": {"type": "string"}}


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

    def test_a_built_file_is_described_or_an_exact_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            def write(path: str, data: object) -> None:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text(json.dumps(data))

            for folder in ("src/data/api", "public/data/api"):
                write(f"{folder}/exams/2026_1.json", {})
            write("public/data/api/vacancy-codes.json", ["SC1003"])
            with patch.dict(formats.FORMATS, {"files": {"public/data/api/vacancy-codes.json": NAMES}}):
                self.assertEqual(formats.check_built(root), [])

                write("public/data/api/vacancy-codes.json", ["SC1003", 7])
                write("public/data/api/exams/2026_1.json", {"SC1003": {}})
                write("public/data/api/extra.json", {})
                write("src/data/api/exams/2026_2.json", {})
                write("src/data/api/indexes/2026_1.json", {})  # its whole folder is missing
                self.assertEqual(
                    formats.check_built(root),
                    [
                        "vacancy-codes.json[1]: 7 is not string",
                        "exams/2026_1.json: differs from src/data/api/exams/2026_1.json. Run pnpm data",
                        "extra.json: not in pipelines/formats.json",
                        "exams/2026_2.json: missing. Run pnpm data",
                        "indexes/2026_1.json: missing. Run pnpm data",
                    ],
                )

    def test_every_format_is_readable(self):
        for schema in [*formats.FORMATS["files"].values(), *formats.FORMATS["$defs"].values()]:
            formats._compile(schema)


if __name__ == "__main__":
    unittest.main()
