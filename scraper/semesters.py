"""
semesters.py
============

Semester names, order and dates, for every scraper script. The names and order
come from src/config/semester-terms.json, which the site reads too.

    due(listed, today)                semesters a scheduled refresh must fetch
    current(published, today)         the semester the site opens on
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
API_DIR = REPO_ROOT / "src" / "data" / "api"
TERMS = {t["code"]: t for t in json.loads((REPO_ROOT / "src" / "config" / "semester-terms.json").read_text())}
CODE_RE = re.compile(rf"\d{{4}};[{''.join(TERMS)}]")
#: Regular semesters before the newest one that can still have exams ahead.
LOOK_BACK = 2


def sort_key(acadsem: str) -> int:
    """Chronological key for "YYYY;S". Never trust the portal's list order:
    it interleaves years inconsistently (2025;S after 2025;1 but 2024;S last)."""
    year, term = acadsem.split(";", 1)
    return int(year) * 10 + TERMS[term]["order"]


def is_special(acadsem: str) -> bool:
    """Special terms run after Semester 2 of the same academic year."""
    return sort_key(acadsem) % 10 > TERMS["2"]["order"]


def label(year: str, term: str) -> str:
    """'2026', 'S' -> 'AY2026 Special Term'."""
    return f"AY{year} {TERMS[term]['name']}"


def short_label(year: str, term: str) -> str:
    """'2026', '2' -> 'AY2026 S2'."""
    return label(year, term).replace("Semester ", "S")


def today_sgt() -> date:
    return datetime.now(timezone(timedelta(hours=8))).date()


def exams_end(acadsem: str, api_dir: Path = API_DIR) -> date | None:
    """Last day of exams: the later of NTU's calendar and the exam timetable."""
    year = acadsem.split(";")[0]
    days = []
    calendar = api_dir / "calendar.json"
    if calendar.exists():
        dates = json.loads(calendar.read_text()).get(year, {}).get("semesters", {}).get(acadsem)
        if dates and "revisionAndExams" in dates:
            days.append(date.fromisoformat(dates["revisionAndExams"]["end"]))
    exams = api_dir / "exams" / f"{acadsem.replace(';', '_')}.json"
    if exams.exists():
        for exam in json.loads(exams.read_text()).values():
            try:
                days.append(datetime.strptime(exam["date"], "%d %B %Y").date())
            except (KeyError, ValueError):
                continue
    return max(days, default=None)


def due(listed: Iterable[str], today: date, api_dir: Path = API_DIR) -> list[str]:
    """Semesters to refresh, oldest first: each regular semester until its exams
    end, and each special term until the next Semester 1 is listed."""
    codes = sorted(set(listed), key=sort_key)
    regular = [c for c in codes if not is_special(c)]
    if not regular:
        return codes[-1:]
    newest = regular[-1]
    targets = []
    for code in regular[-1 - LOOK_BACK :]:
        end = exams_end(code, api_dir)
        # A new semester has no dates yet; an old one without dates is history.
        if (code == newest) if end is None else today <= end:
            targets.append(code)
    return targets + [c for c in codes if is_special(c) and sort_key(c) > sort_key(newest)]


def published(api_dir: Path = API_DIR) -> list[str]:
    """Semesters with courses in src/data/api."""
    files = (api_dir / "metadata").glob("*.json")
    return [p.stem.replace("_", ";") for p in files if json.loads(p.read_text())]


def current(codes: Iterable[str], today: date, api_dir: Path = API_DIR) -> str:
    """The semester the site opens on: the newest one, except that a special
    term waits until Semester 2 exams of the same year are over."""
    for code in sorted(codes, key=sort_key, reverse=True):
        if is_special(code):
            end = exams_end(f"{code.split(';')[0]};2", api_dir)
            if end is None or today <= end:
                continue
        return code
    raise ValueError("no published semester")
