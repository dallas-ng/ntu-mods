"""
check.py
========

Gate between "scraped" and "published". Validates a semester's
03_mdata / 04_indexes / 05_exams triplet against the data invariants and diffs
it against what is live in src/data/api. Exit 1 = do not publish.

    python3 check.py "2026;2"      # a scraped semester, before it is published
    python3 check.py --committed   # the files in src/data/api, as CI runs it

``main.py`` runs the first automatically before --upsync.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

import convert

SCRAPER_DIR = Path(__file__).resolve().parent
DATA_DIR = SCRAPER_DIR / "data"
API_DIR = SCRAPER_DIR.parent / "src" / "data" / "api"

SLOT_TYPES = {"LEC", "LAB", "SEM", "TUT", "DES", "PRJ"}
TIME_RE = re.compile(r"^(\d{2})(\d{2})-(\d{2})(\d{2})$")
CLOCK_RE = re.compile(r"^\d{1,2}\.\d{2} [ap]m$")
#: New total below this fraction of the live total is a portal failure, not churn.
MIN_KEEP = 0.8
#: Below this it still publishes, with a warning to read in the pull request.
WARN_KEEP = 0.95
#: A programme with this many live courses or more never empties overnight.
MIN_PROGRAMME = 3
#: Committed semesters older than this predate the current converter.
COMMITTED_FROM = ("2025", "2")
#: More than this share of surviving courses losing a content-portal field means step 2b failed.
MAX_FIELD_LOSS = 0.05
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

    # --- invariants -------------------------------------------------------
    for code, m in mdata.items():
        for k in ("code", "title", "au", "searchKeys"):
            if not m.get(k):
                problems.append(f"mdata {code}: missing {k}")
        try:
            if float(m.get("au", "x")) < 0:
                problems.append(f"mdata {code}: au={m['au']!r} negative")
        except ValueError:
            problems.append(f"mdata {code}: au={m.get('au')!r} not a number")
        p = m.get("prerequisite")
        if p is not None and not (isinstance(p, list) and all(isinstance(g, list) and all(isinstance(x, str) for x in g) for g in p)):
            problems.append(f"mdata {code}: prerequisite not list[list[str]]")
        for k, v in m.items():
            if v == "":
                problems.append(f"mdata {code}: empty string in {k}")

    no_day = 0
    for code, by_index in indexes.items():
        if mdata and code not in mdata:
            problems.append(f"indexes {code}: not in mdata")
        for index, slots in by_index.items():
            for s in slots:
                if set(s) != {"key", "type", "group", "day", "time", "venue", "remarks", "duration"} or s["key"] != index:
                    problems.append(f"indexes {code}/{index}: bad slot shape")
                    continue
                if s["type"] not in SLOT_TYPES:
                    notes.append(f"indexes {code}/{index}: unknown type {s['type']!r}")
                if s["day"] == 0:
                    no_day += 1
                elif s["day"] not in range(1, 8):
                    problems.append(f"indexes {code}/{index}: day={s['day']}")
                if m := TIME_RE.match(s["time"]):
                    h1, m1, h2, m2 = map(int, m.groups())
                    start, end = h1 * 60 + m1, h2 * 60 + m2
                    if not (0 <= start < end <= 23 * 60 + 59):
                        problems.append(f"indexes {code}/{index}: time {s['time']} out of range")
                    elif s["duration"] != -(-(end - start) // 30):
                        problems.append(f"indexes {code}/{index}: duration {s['duration']} != ceil({end - start}/30)")
                elif s["time"]:
                    problems.append(f"indexes {code}/{index}: time {s['time']!r} not HHMM-HHMM")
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
        if not 1 <= e.get("day", 0) <= 7:
            problems.append(f"exams {code}: day={e.get('day')}")
        try:
            exam_date = datetime.strptime(e.get("date", ""), "%d %B %Y")
        except ValueError:
            problems.append(f"exams {code}: date={e.get('date')!r}")
        else:
            if expected_year is not None and exam_date.year != expected_year:
                problems.append(f"exams {code}: date {e['date']!r} is in {exam_date.year}, expected {expected_year}")
            if e.get("day") != exam_date.weekday() + 1:
                problems.append(f"exams {code}: day={e.get('day')} != {exam_date.weekday() + 1} for {e['date']!r}")
        for k in ("start_time", "end_time"):
            if not CLOCK_RE.match(e.get(k, "")):
                problems.append(f"exams {code}: {k}={e.get(k)!r}")

    empty = [c for c in mdata if not indexes.get(c)]
    if indexes and empty:
        notes.append(f"{len(empty)} courses with zero indexes (may be distance learning): {empty[:10]}")

    # --- diff against live ------------------------------------------------
    if live is None:
        notes.append("no live data for this semester yet — first publish, diff skipped")
        return problems, notes

    for kind, new in (("mdata", mdata), ("indexes", indexes), ("exams", exams)):
        old = live[kind]
        if scope and (kind == "exams") != (scope == "exams"):
            continue  # not part of this run
        common = set(new) & set(old)
        changed = sum(new[k] != old[k] for k in common)
        notes.append(f"{kind}: live {len(old)} -> new {len(new)} | +{len(set(new) - set(old))} -{len(set(old) - set(new))} ~{changed}")
        if old and len(new) < len(old) * MIN_KEEP:
            shrunk.append(f"{kind}: new total {len(new)} is below {MIN_KEEP:.0%} of live {len(old)} — looks like a portal failure")
        elif old and len(new) < len(old) * WARN_KEEP:
            notes.append(f"WARNING {kind}: {len(old) - len(new)} fewer than live ({len(old)} -> {len(new)}), check it is real")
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
                if f != "prerequisite" and common and len(lost) > len(common) * MAX_FIELD_LOSS:
                    problems.append(f"mdata: {len(lost)}/{len(common)} surviving courses lost {f} — content scrape (step 2b) failed")
    return problems, notes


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
    problems, notes = check(
        *(_read(_contained(DATA_DIR, DATA_DIR / f"{n}_{key}.json")) for n in ("03_mdata", "04_indexes", "05_exams")),
        live,
        acadsem,
        scope,
        accept_drop,
    )
    _report(acadsem, problems, notes)
    return problems


def check_committed(api_dir: Path = API_DIR) -> bool:
    """Check the files the site is built from, however they were edited."""
    ok = True
    keys = sorted(p.stem for p in (api_dir / "metadata").glob("*.json"))
    for key in keys:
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
