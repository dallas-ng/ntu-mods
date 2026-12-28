"""
formats.py
==========

Checks data files against pipelines/formats.json, the one description of every
data file. That file is standard JSON Schema; this reads the few keywords it uses
with the standard library only, and refuses any other keyword.

    python3 formats.py            # every file in src/data
    python3 formats.py --built    # every file pnpm data wrote to public/data/api

``check.py`` uses it on a new scrape, ``scripts/pipeline.mjs`` after every run,
and CI on every change.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any, Callable, Iterator

REPO_ROOT = Path(__file__).resolve().parent.parent
FORMATS = json.loads((REPO_ROOT / "pipelines" / "formats.json").read_text())

SOURCE, COPIED, BUILT = "src/data/", "src/data/api/", "public/data/api/"
#: What pnpm data reads from COPIED without serving it. It must copy the rest.
NOT_COPIED = {"metadata", "semesters.json", "current-semester.json"}

Check = Callable[[Any, str], Iterator[str]]

NOTES = {"title", "description", "examples"}
KEYWORDS = NOTES | {
    "$ref", "type", "enum", "pattern", "minLength", "minimum", "maximum",
    "items", "minItems", "properties", "required", "additionalProperties", "propertyNames",
}
#: Exact Python types, so that true is not a number.
TYPES = {
    "object": (dict,), "array": (list,), "string": (str,), "boolean": (bool,),
    "integer": (int,), "number": (int, float), "null": (type(None),),
}
_refs: dict[str, Check] = {}


def _ref(ref: str) -> Check:
    if ref not in _refs:
        name = ref.removeprefix("#/$defs/")
        _refs[ref] = _compile(FORMATS["$defs"][name])
    return _refs[ref]


def _pattern(source: str) -> re.Pattern[str]:
    # In Python $ also allows a line break at the end. In JSON Schema it does not.
    return re.compile(re.sub(r"\$$", r"\\Z", source))


def _compile(schema: dict[str, Any]) -> Check:
    if unknown := set(schema) - KEYWORDS:
        raise ValueError(f"formats.py does not know {sorted(unknown)}: add it, or the rule is not checked")
    if "$ref" in schema:
        if rest := set(schema) - NOTES - {"$ref"}:
            raise ValueError(f"$ref next to {sorted(rest)}: put the rule in the definition")
        return _ref(schema["$ref"])

    names = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
    types = {t for name in names for t in TYPES[name]}
    enum, low, high = schema.get("enum"), schema.get("minimum"), schema.get("maximum")
    pattern = _pattern(schema["pattern"]) if "pattern" in schema else None
    shortest, fewest = schema.get("minLength", 0), schema.get("minItems", 0)
    required, closed = schema.get("required", []), schema.get("additionalProperties") is False
    fields = {name: _compile(s) for name, s in schema.get("properties", {}).items()}
    other = _compile(schema["additionalProperties"]) if isinstance(schema.get("additionalProperties"), dict) else None
    item = _compile(schema["items"]) if "items" in schema else None
    name_pattern = schema.get("propertyNames", {}).get("pattern")
    key_name = _pattern(name_pattern) if name_pattern else None

    def check(value: Any, at: str) -> Iterator[str]:
        kind = type(value)
        if kind not in types:
            yield f"{at}: {value!r:.60} is not {' or '.join(names)}"
        elif enum is not None and value not in enum:
            yield f"{at}: {value!r:.60} is not one of {', '.join(enum)}"
        elif kind is str:
            if len(value) < shortest:
                yield f"{at}: empty"
            elif pattern and not pattern.search(value):
                yield f"{at}: {value!r:.60} does not look like {schema['pattern']}"
        elif kind is int or kind is float:
            if (low is not None and value < low) or (high is not None and value > high) or value != value:
                yield f"{at}: {value} is out of range"
        elif kind is list:
            if len(value) < fewest:
                yield f"{at}: empty"
            if item:
                for i, v in enumerate(value):
                    yield from item(v, f"{at}[{i}]")
        elif kind is dict:
            for name in required:
                if name not in value:
                    yield f"{at}: missing {name}"
            for name, v in value.items():
                if key_name and not key_name.search(name):
                    yield f"{at}: {name!r:.60} does not look like {name_pattern}"
                if rule := fields.get(name, other):
                    yield from rule(v, f"{at}.{name}")
                elif closed:
                    yield f"{at}: unknown field {name}"

    return check


def problems(data: Any, files: str, name: str) -> list[str]:
    """What is wrong with ``data``, called ``name``, as one of ``files``: a key of
    ``files`` in formats.json, like src/data/api/exams/*.json."""
    return list(_compile(FORMATS["files"][files])(data, name))


def check_files(root: Path = REPO_ROOT, folder: str = SOURCE) -> list[str]:
    """Every data file in ``folder`` that has a format, whoever wrote it."""
    found: list[str] = []
    for files in FORMATS["files"]:
        if not files.startswith(folder):
            continue
        paths = sorted(root.glob(files))
        if not paths:
            found.append(f"{files}: no such file")
        for path in paths:
            name = path.relative_to(root / folder).as_posix()
            try:
                found += problems(json.loads(path.read_text()), files, name)
            except ValueError as e:
                found.append(f"{name}: not JSON ({e})")
    return found


def check_built(root: Path = REPO_ROOT) -> list[str]:
    """Every file the site serves under /data/api: it has a format of its own, or it
    is an exact copy of the file it came from, which check_files covers."""
    built, source = root / BUILT, root / COPIED
    described = {path for files in FORMATS["files"] for path in root.glob(files)}
    copies = sorted(p.relative_to(built) for p in built.rglob("*") if p.is_file() and p not in described)
    found = check_files(root, BUILT)
    for name in copies:
        if not (source / name).is_file():
            found.append(f"{name.as_posix()}: not in pipelines/formats.json")
        elif json.loads((built / name).read_text()) != json.loads((source / name).read_text()):
            found.append(f"{name.as_posix()}: differs from {COPIED}{name.as_posix()}. Run pnpm data")
    for original in sorted(source.rglob("*.json")):
        name = original.relative_to(source)
        if name.parts[0] not in NOT_COPIED and not (built / name).is_file():
            found.append(f"{name.as_posix()}: missing. Run pnpm data")
    return found


def report(found: list[str]) -> bool:
    for problem in found[:50]:
        print(f"  PROBLEM: {problem}")
    if len(found) > 50:
        print(f"  ... and {len(found) - 50} more problems")
    print(f"[Formats] {'every data file matches pipelines/formats.json' if not found else f'{len(found)} problem(s)'}")
    return not found


if __name__ == "__main__":
    sys.exit(0 if report(check_built() if "--built" in sys.argv[1:] else check_files()) else 1)
