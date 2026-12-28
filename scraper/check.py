"""
check.py
========

Gate between "scraped" and "published". Validates a semester's
03_mdata / 04_indexes / 05_exams triplet against pipelines/formats.json and the
rules between records, and diffs it against what is live in src/data/api.
Exit 1 = do not publish.

    python3 check.py "2026;2"      # a scraped semester, before it is published
    python3 check.py --committed   # every file in src/data, as CI runs it

``courses.py`` runs the first automatically before --upsync.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

import convert
import formats

SCRAPER_DIR = Path(__file__).resolve().parent
DATA_DIR = SCRAPER_DIR / "data"
REPO_ROOT = SCRAPER_DIR.parent
API_DIR = REPO_ROOT / "src" / "data" / "api"

SLOT_TYPES = set(formats.FORMATS["$defs"]["Index"]["properties"]["type"]["examples"])
#: New total below this fraction of the live total is a portal failure, not churn.
MIN_KEEP = 0.8
#: Below this it still publishes, with a warning to read in the pull request.
WARN_KEEP = 0.95
#: A programme with this many live courses or more never empties overnight.
MIN_PROGRAMME = 3
#: Committed semesters older than this predate the current converter.
COMMITTED_FROM = ("2025", "2")
#: More than this share of surviving courses or indexes losing a field means the
#: scrape failed. Real refreshes: at most 0.2%, for any field.
MAX_FIELD_LOSS = 0.05
#: Real semesters: courses without an index are at most 0.5%.
MAX_NO_INDEX = 0.1
#: Real semesters: classes with no time, day or type are at most 1.2%.
MAX_MISSING_FIELD = 0.1
#: Real semesters: the busiest weekday holds at most 35% of classes.
MAX_BUSIEST_DAY = 0.6
#: Real refreshes change the day or time of at most 37.5% of surviving indexes.
MAX_TIMETABLE_CHANGE = 0.5
#: Tiny special terms have fewer classes; skip the share checks above.
MIN_SLOTS_FOR_CHECKS = 100
#: A dozen exams or so are for courses nobody can register for. More than this
#: share means the codes do not match, or it is another school's timetable.
MAX_ORPHAN_EXAMS = 0.1
#: 2025;2 holds NTU's postgraduate timetable. The undergraduate one was never
#: saved, and NTU no longer lists it.
OTHER_EXAMS = {"2025;2"}


def check(
    mdata: dict,
    indexes: dict,
    exams: dict,
    live: dict[str, dict] | None,
    acadsem: str | None = None,
    scope: str | None = None,
    accept_drop: bool = False,
) -> tuple[list[str], list[str]]:
    """Returns ``(problems, notes)``. Any problem means do not publish.

    ``scope`` is what the run scraped ("courses", "exams" or None for both).
    ``accept_drop`` turns the shrink checks into warnings, for a person who has
    confirmed that a large drop is real, or that so many exams match no course.
    Empty data is never accepted.
    """
    problems: list[str] = []
    notes: list[str] = []
    shrunk = notes if accept_drop else problems

    if scope != "exams":
        problems += [f"{kind}: empty" for kind, data in (("mdata", mdata), ("indexes", indexes)) if not data]

    # --- each record on its own: pipelines/formats.json -------------------
    for kind, folder, data in (("mdata", "metadata", mdata), ("indexes", "indexes", indexes), ("exams", "exams", exams)):
        problems += formats.problems(data, f"src/data/api/{folder}/*.json", kind)
    if problems:
        return problems, notes  # the checks below need well-formed records

    # --- records that must agree ------------------------------------------
    for kind, data, name in (("mdata", mdata, "code"), ("exams", exams, "key")):
        problems += [f"{kind} {code}: {name}={r[name]!r}" for code, r in data.items() if r[name] != code]
    no_day = 0
    for code, by_index in indexes.items():
        if mdata and code not in mdata:
            problems.append(f"indexes {code}: not in mdata")
        for index, slots in by_index.items():
            for s in slots:
                if s["key"] != index:
                    problems.append(f"indexes {code}/{index}: key={s['key']!r}")
                if s["type"] not in SLOT_TYPES:
                    notes.append(f"indexes {code}/{index}: unknown type {s['type']!r}")
                if s["day"] is None:  # only in semesters from before the current converter
                    problems.append(f"indexes {code}/{index}: day=None")
                elif s["day"] == 0:
                    no_day += 1
                if s["time"]:
                    h1, m1, h2, m2 = (int(s["time"][i : i + 2]) for i in (0, 2, 5, 7))
                    start, end = h1 * 60 + m1, h2 * 60 + m2
                    if not (0 <= start < end <= 23 * 60 + 59):
                        problems.append(f"indexes {code}/{index}: time {s['time']} out of range")
                    elif s["duration"] != -(-(end - start) // 30):
                        problems.append(f"indexes {code}/{index}: duration {s['duration']} != ceil({end - start}/30)")
    if no_day:
        notes.append(f"{no_day} slots with no scheduled day (day=0) — valid for distance learning, flag if unexpectedly high")

    courses = mdata or (live or {}).get("mdata")  # an exams-only run has no courses of its own
    orphans = [c for c in exams if courses and c not in courses]
    if len(orphans) > max(20, len(exams) * MAX_ORPHAN_EXAMS) and acadsem not in OTHER_EXAMS:
        shrunk.append(f"exams: {len(orphans)} of {len(exams)} are for courses not in this semester: {orphans[:10]}")
    elif orphans:
        notes.append(f"{len(orphans)} exams for courses not in mdata (normal, a dozen or so): {orphans[:10]}")
    expected_year = convert.expected_exam_year(acadsem) if acadsem else None
    for code, e in exams.items():
        try:
            exam_date = datetime.strptime(e["date"], "%d %B %Y")
        except ValueError:
            problems.append(f"exams {code}: date={e['date']!r}")
            continue
        if expected_year is not None and exam_date.year != expected_year:
            problems.append(f"exams {code}: date {e['date']!r} is in {exam_date.year}, expected {expected_year}")
        if e["day"] != exam_date.weekday() + 1:
            problems.append(f"exams {code}: day={e['day']} != {exam_date.weekday() + 1} for {e['date']!r}")

    empty = [c for c in mdata if not indexes.get(c)]
    if indexes and empty:
        notes.append(f"{len(empty)} courses with zero indexes (may be distance learning): {empty[:10]}")

    shrunk += _local_index_checks(mdata, indexes, scope)

    # --- diff against live ------------------------------------------------
    if live is None:
        notes.append("no live data for this semester yet — first publish, diff skipped")
        return problems, notes

    for kind, new in (("mdata", mdata), ("indexes", indexes), ("exams", exams)):
        old = live[kind]
        if not _in_scope(kind, scope):
            continue
        if old and not new:
            problems.append(f"{kind}: empty, but the site has {len(old)}")
        common = set(new) & set(old)
        changed = sum(new[k] != old[k] for k in common)
        notes.append(f"{kind}: live {len(old)} -> new {len(new)} | +{len(set(new) - set(old))} -{len(set(old) - set(new))} ~{changed}")
        _check_total(kind, len(old), len(new), shrunk, notes)
        if kind == "indexes":
            blocks, index_notes = _index_checks(old, new)
            shrunk += blocks
            notes += index_notes
        if kind == "mdata":
            before, after = programme_sizes(old), programme_sizes(new)
            gone = sorted(p for p, n in before.items() if n and not after[p])
            large = [f"{p} ({before[p]})" for p in gone if before[p] >= MIN_PROGRAMME]
            if large:
                shrunk.append(f"mdata: {len(large)} programmes lost every course: {large[:10]}")
            if small := [p for p in gone if before[p] < MIN_PROGRAMME]:
                notes.append(f"WARNING mdata: {len(small)} small programmes lost every course: {small[:10]}")
            for f in ("description", "gradeType", "prerequisite"):
                lost = [k for k in common if old[k].get(f) and not new[k].get(f)]
                if lost:
                    notes.append(f"mdata: {len(lost)} surviving courses lost {f}: {sorted(lost)[:10]}")
                if len(lost) > len(common) * MAX_FIELD_LOSS:
                    problems.append(f"mdata: {len(lost)}/{len(common)} surviving courses lost {f}: course scrape failed")
    return problems, notes


def _in_scope(kind: str, scope: str | None) -> bool:
    """Whether a run with this ``scope`` scraped ``kind``."""
    return not scope or (kind == "exams") == (scope == "exams")


def _local_index_checks(mdata: dict, indexes: dict, scope: str | None) -> list[str]:
    """Blocking messages for a scrape that kept courses but lost class details."""
    if scope == "exams":
        return []
    slots = [s for by_index in indexes.values() for group in by_index.values() for s in group]
    if len(slots) < MIN_SLOTS_FOR_CHECKS:
        return []
    blocking = []
    without_index = sum(1 for c in mdata if not indexes.get(c))
    if mdata and without_index > len(mdata) * MAX_NO_INDEX:
        blocking.append(f"indexes: {without_index} of {len(mdata)} courses have no index")
    for field, count in (
        ("time", sum(not s["time"] for s in slots)),
        ("day", sum(not s["day"] for s in slots)),
        ("type", sum(not s["type"] for s in slots)),
    ):
        if count > len(slots) * MAX_MISSING_FIELD:
            blocking.append(f"indexes: {count} of {len(slots)} classes have no {field}")
    days = Counter(s["day"] for s in slots if s["day"])
    if days:
        day, count = days.most_common(1)[0]
        if count > sum(days.values()) * MAX_BUSIEST_DAY:
            blocking.append(f"indexes: {count} of {sum(days.values())} classes are on day {day}")
    return blocking


def _check_total(kind: str, old: int, new: int, shrunk: list[str], notes: list[str]) -> None:
    """Block or warn when a total falls below the live one."""
    if old and new < old * MIN_KEEP:
        shrunk.append(f"{kind}: new total {new} is below {MIN_KEEP:.0%} of live {old} — looks like a portal failure")
    elif old and new < old * WARN_KEEP:
        notes.append(f"WARNING {kind}: {old - new} fewer than live ({old} -> {new}), check it is real")


def _has_field(slots: list[dict], field: str) -> bool:
    return any(s[field] for s in slots)


def _index_checks(old: dict, new: dict) -> tuple[list[str], list[str]]:
    """Blocking messages and notes for a new indexes file against the live one."""
    blocking: list[str] = []
    notes: list[str] = []
    old_indexes = sum(len(by_index) for by_index in old.values())
    new_indexes = sum(len(by_index) for by_index in new.values())
    old_classes = sum(len(slots) for by_index in old.values() for slots in by_index.values())
    new_classes = sum(len(slots) for by_index in new.values() for slots in by_index.values())
    _check_total("indexes", old_indexes, new_indexes, blocking, notes)
    _check_total("indexes classes", old_classes, new_classes, blocking, notes)
    notes.append(f"indexes: live {old_indexes} -> new {new_indexes} | classes live {old_classes} -> new {new_classes}")
    surviving = [(c, i) for c, by_index in old.items() for i in by_index if i in new.get(c, {})]
    if not surviving:
        return blocking, notes

    for field in ("venue", "time", "day", "type", "remarks"):  # remarks hold the teaching weeks
        lost = [f"{c}/{i}" for c, i in surviving if _has_field(old[c][i], field) and not _has_field(new[c][i], field)]
        if lost and len(lost) > len(surviving) * MAX_FIELD_LOSS:
            blocking.append(f"indexes: {len(lost)}/{len(surviving)} surviving indexes lost {field}: class scrape failed")
        elif lost:
            notes.append(f"indexes: {len(lost)} surviving indexes lost {field}: {sorted(lost)[:10]}")

    timetable_changed = sum(
        {(s["day"], s["time"]) for s in old[c][i]} != {(s["day"], s["time"]) for s in new[c][i]} for c, i in surviving
    )
    if timetable_changed > len(surviving) * MAX_TIMETABLE_CHANGE:
        blocking.append(
            f"indexes: {timetable_changed}/{len(surviving)} surviving indexes changed day/time: looks like a parsing failure"
        )
    return blocking, notes


def programme_sizes(mdata: dict) -> Counter[str]:
    """Courses listed under each programme key."""
    return Counter(key for m in mdata.values() for key in m.get("searchKeys") or [])


def _contained(base: Path, path: Path) -> Path:
    root = base.resolve()
    resolved = path.resolve()
    if not resolved.is_relative_to(root):
        raise ValueError(f"Path escapes {root}: {resolved}")
    return resolved


def _read(path: Path) -> dict:
    """Missing file = {} — lets --scope exams run without a course scrape."""
    return json.loads(path.read_text()) if path.exists() else {}


def _report(acadsem: str, problems: list[str], notes: list[str]) -> bool:
    print(f"[Check] {acadsem}")
    for n in notes:
        print(f"  note: {n}")
    for p in problems[:50]:
        print(f"  PROBLEM: {p}")
    if len(problems) > 50:
        print(f"  ... and {len(problems) - 50} more problems")
    print(f"  {'OK — safe to publish' if not problems else f'{len(problems)} problem(s) — do not publish'}")
    return not problems


def check_semester(acadsem: str, scope: str | None = None, accept_drop: bool = False) -> list[str]:
    """Run the check for one semester, print the report, return its problems."""
    if not re.fullmatch(r"\d{4};[0-9A-Za-z]+", acadsem):
        raise SystemExit(f"'{acadsem}' is not a semester code like 2026;2")
    key = acadsem.replace(";", "_")
    live = None
    if _contained(API_DIR, API_DIR / "metadata" / f"{key}.json").exists():
        live = {
            k: _read(_contained(API_DIR, API_DIR / d / f"{key}.json"))
            for k, d in (("mdata", "metadata"), ("indexes", "indexes"), ("exams", "exams"))
        }
    # A file outside the scope is from an earlier run, and is not published now.
    scraped = (
        _read(_contained(DATA_DIR, DATA_DIR / f"{n}_{key}.json")) if _in_scope(kind, scope) else {}
        for kind, n in (("mdata", "03_mdata"), ("indexes", "04_indexes"), ("exams", "05_exams"))
    )
    problems, notes = check(
        *scraped,
        live,
        acadsem,
        scope,
        accept_drop,
    )
    _report(acadsem, problems, notes)
    return problems


def check_committed(root: Path = REPO_ROOT) -> bool:
    """Check every data file the site is built from, however it was edited."""
    if not formats.report(formats.check_files(root)):
        return False
    ok = True
    api_dir = root / "src" / "data" / "api"
    for key in sorted(p.stem for p in (api_dir / "metadata").glob("*.json")):
        if tuple(key.split("_")) < COMMITTED_FROM:
            continue
        mdata, indexes, exams = (_read(api_dir / d / f"{key}.json") for d in ("metadata", "indexes", "exams"))
        problems, notes = check(mdata, indexes, exams, None, key.replace("_", ";"))
        ok = _report(key.replace("_", ";"), problems, [n for n in notes if not n.startswith("no live data")]) and ok
    return ok


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit('usage: python3 check.py "YYYY;S" | --committed')
    if sys.argv[1] == "--committed":
        sys.exit(0 if check_committed() else 1)
    sys.exit(1 if check_semester(sys.argv[1]) else 0)
