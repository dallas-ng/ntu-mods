"""
portal.py
=========

Everything that talks to NTU. Three portals, plus the PDFs on www.ntu.edu.sg:

- schedule portal (wish.wis.ntu.edu.sg/.../aus_schedule.*): semester list,
  programme list, per-programme class schedules
- content portal (wis.ntu.edu.sg/.../AUS_SUBJ_CONT.*): per-programme course
  descriptions, grade type, restriction fields
- exam portal (wis.ntu.edu.sg/.../exam_timetable_und.*): the released exam
  timetable, including the per-semester ``p_plan_no`` it is filed under
- academic calendars page (www.ntu.edu.sg/.../academic-calendars): links to
  the semester calendar PDF that ``academic_calendar.py`` parses
- academic structure page (www.ntu.edu.sg/.../academic-structure): links to
  the AU requirements PDF that ``programme_au.py`` parses

HTTP goes through one ``requests.Session`` per thread with keep-alive, a
timeout and retries on 5xx — the schedule scrape is ~700 programmes x 2
portals, so connection reuse is most of the speed.
"""

from __future__ import annotations

import re
import sys
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import TypeVar
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

import blood_shadow

SCHEDULE_MAIN_URL = "https://wish.wis.ntu.edu.sg/webexe/owa/aus_schedule.main"
SCHEDULE_PROGRAMMES_URL = "https://wish.wis.ntu.edu.sg/webexe/owa/AUS_SCHEDULE.main_display"
SCHEDULE_DISPLAY_URL = "https://wish.wis.ntu.edu.sg/webexe/owa/AUS_SCHEDULE.main_display1"
CONTENT_DISPLAY_URL = "https://wis.ntu.edu.sg/webexe/owa/AUS_SUBJ_CONT.main_display1"
EXAM_MAIN_URL = "https://wis.ntu.edu.sg/webexe/owa/exam_timetable_und.main"
EXAM_PLANS_URL = "https://wis.ntu.edu.sg/webexe/owa/exam_timetable_und.MainSubmit"
EXAM_DETAIL_URL = "https://wis.ntu.edu.sg/webexe/owa/exam_timetable_und.Get_detail"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36"
    ),
    "Origin": "https://wish.wis.ntu.edu.sg",
    "Referer": SCHEDULE_MAIN_URL,
}
CALENDAR_PAGE_URL = "https://www.ntu.edu.sg/admissions/matriculation/academic-calendars"
STRUCTURE_PAGE_URL = "https://www.ntu.edu.sg/admissions/matriculation/academic-structure"
TIMEOUT = 90

#: What a scraper exits with when the site it reads is down, so the run is not
#: reported as blocked data (scripts/pipeline.mjs).
EXIT_SITE_DOWN = 75

#: Tries for a page NTU answers with 200 but that is not the page asked for.
PAGE_TRIES = 3
PAGE_RETRY_SECONDS = 5


class PortalError(RuntimeError):
    """NTU answered, but not with the page that was asked for."""


_local = threading.local()


def _session() -> requests.Session:
    """Per-thread session: keep-alive + retry on transient server errors."""
    s = getattr(_local, "session", None)
    if s is None:
        s = requests.Session()
        s.headers.update(HEADERS)
        retry = Retry(total=3, backoff_factor=2, status_forcelist=(500, 502, 503, 504),
                      allowed_methods=("GET", "POST"))
        s.mount("https://", HTTPAdapter(max_retries=retry, pool_maxsize=4))
        _local.session = s
    return s


def _fetch(url: str, data=None, referer: str | None = None) -> str:
    """GET when ``data`` is None, else POST."""
    headers = {"Referer": referer} if referer else None
    r = _session().request("POST" if data is not None else "GET", url, data=data, headers=headers, timeout=TIMEOUT)
    r.raise_for_status()
    return r.text


def _fetch_page(url: str, data, is_real: Callable[[str], bool], what: str, referer: str | None = None) -> str:
    """Fetch a page that must prove it is the real one. NTU sends some error
    pages with status 200, and an error page parses as "no courses"."""
    for attempt in range(PAGE_TRIES):
        if attempt:
            time.sleep(PAGE_RETRY_SECONDS * attempt)
        html = _fetch(url, data, referer)
        if is_real(html):
            return html
    raise PortalError(f"{what}: NTU sent an error page {PAGE_TRIES} times")


def _has_select(name: str) -> Callable[[str], bool]:
    return lambda html: re.search(rf"<select[^>]*name=[\"']?{name}\b", html, re.I) is not None


def _select_values(html: str, name: str) -> list[tuple[str, str]]:
    """(value, label) of every non-empty option in ``<select name=...>``."""
    select = BeautifulSoup(html, "html.parser").find("select", attrs={"name": name})
    if not select:
        raise PortalError(f"Portal page has no '{name}' dropdown — layout changed or error page.")
    return [(o["value"], o.get_text(strip=True)) for o in select.find_all("option") if o.get("value")]


# ---------------------------------------------------------------------------
# Schedule portal
# ---------------------------------------------------------------------------

def fetch_semesters() -> list[dict[str, str]]:
    """``[{"code": "2026;1", "name": "Acad Yr 2026 Semester 1"}, ...]``, newest first."""
    html = _fetch_page(SCHEDULE_MAIN_URL, None, _has_select("acadsem"), "semester list")
    return [{"code": v, "name": n} for v, n in _select_values(html, "acadsem")]


def fetch_programmes(acadsem: str) -> list[str]:
    """Programme codes (``'CSC;;1;F'``) offered in ``acadsem``.

    Must POST with the semester: the landing page only lists programmes for
    whichever semester it happens to default to (often a tiny Special Term).
    """
    form = {"acadsem": acadsem, "boption": "x", "staff_access": "false"}
    html = _fetch_page(SCHEDULE_PROGRAMMES_URL, form, _has_select("r_course_yr"), f"programme list {acadsem}")
    return [v for v, label in _select_values(html, "r_course_yr") if "---" not in v and "---" not in label]


def is_schedule_page(html: str, acadsem: str) -> bool:
    """True for a real class schedule, which names its semester even when the
    programme has no courses. An error page does not."""
    year, sem = acadsem.split(";", 1)
    label = f"Semester {sem}" if sem in ("1", "2") else ""
    return re.search(rf"Class Schedule\s+{year}\s+{label}", html) is not None and "</html>" in html.lower()


def is_content_page(html: str, acadsem: str) -> bool:
    """True for a real course content page: a heading that names the semester,
    or NTU's own "No Courses found" for a programme without any."""
    year, sem = acadsem.split(";", 1)
    if "</html>" not in html.lower():
        return False
    label = f"Semester {sem}" if sem in ("1", "2") else ""
    return "No Courses found" in html or re.search(rf">[^<>]*\b{year}\s+{label}", html) is not None


def fetch_schedule(acadsem: str, programme: str) -> list[dict]:
    """Class schedule for one programme in one semester."""
    payload = [  # NTU's CGI wants acadsem twice.
        ("acadsem", acadsem), ("r_course_yr", programme),
        ("r_subj_code", "Enter Keywords or Course Code"), ("r_search_type", "F"),
        ("boption", "CLoad"), ("acadsem", acadsem), ("staff_access", "false"),
    ]
    html = _fetch_page(SCHEDULE_DISPLAY_URL, payload, lambda h: is_schedule_page(h, acadsem), f"schedule {programme}")
    courses = parse_schedule_html(html)
    blood_shadow.record_page("schedule", acadsem, programme, html, courses)
    return courses


def fetch_content(acadsem: str, programme: str) -> list[dict]:
    """Course content (description, grade type, restrictions) for one programme."""
    year, sem = acadsem.split(";", 1)
    payload = [
        ("acadsem", f"{year}_{sem}"), ("r_course_yr", programme),
        ("r_subj_code", "Enter Keywords or Course Code"), ("boption", "CLoad"),
        ("acad", year), ("semester", sem), ("acadsem", f"{year}_{sem}"),
    ]
    html = _fetch_page(CONTENT_DISPLAY_URL, payload, lambda h: is_content_page(h, acadsem), f"content {programme}")
    courses = parse_content_html(html)
    blood_shadow.record_page("content", acadsem, programme, html, courses)
    return courses


def scrape_semester(acadsem: str, workers: int = 4) -> tuple[dict, dict]:
    """Scrape schedule + content for every programme, in one thread pool.

    Returns ``(courses, content)``, each ``{programme: [course, ...]}``. Any
    programme that still fails after retries aborts the whole scrape — partial
    output is worse than none, because a load replaces the semester.
    """
    if acadsem not in {s["code"] for s in fetch_semesters()}:
        raise ValueError(f"Semester '{acadsem}' is not listed on the schedule portal.")
    programmes = fetch_programmes(acadsem)
    print(f"  {len(programmes)} programmes in {acadsem}")

    jobs = [(fetch_schedule, p) for p in programmes] + [(fetch_content, p) for p in programmes]
    done = 0
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = [(fn, p, pool.submit(fn, acadsem, p)) for fn, p in jobs]
        results = {fetch_schedule: {}, fetch_content: {}}
        for fn, p, fut in futures:
            results[fn][p] = fut.result()
            done += 1
            if done % 100 == 0 or done == len(jobs):
                print(f"  {done}/{len(jobs)} requests done")
    return results[fetch_schedule], results[fetch_content]


_TITLE_JUNK = re.compile(r"[\*~#]+$")


def parse_schedule_html(html: str) -> list[dict]:
    """Parse AUS_SCHEDULE.main_display1: alternating metadata tables (no
    ``border``) and schedule tables (``border``)."""
    soup = BeautifulSoup(html, "html.parser")
    tables = soup.find_all("table")
    courses: list[dict] = []
    i = 0
    while i < len(tables):
        table = tables[i]
        first_row = table.find("tr")
        cells = first_row.find_all(["td", "th"]) if first_row else []
        is_header = (
            not table.has_attr("border") and len(cells) >= 3
            and "AU" in cells[-1].get_text(strip=True)
        )
        if not is_header:
            i += 1
            continue

        credit_m = re.search(r"([0-9]*\.?[0-9]+)", cells[-1].get_text(strip=True))
        fields: dict[str, str] = {}
        tag = None
        for row in table.find_all("tr")[1:]:
            tag = _extract_fields(row, fields, tag)

        # Following non-border tables carry more labelled rows / description.
        j = i + 1
        while j < len(tables) and not tables[j].has_attr("border"):
            tag = None
            for row in tables[j].find_all("tr"):
                tag = _extract_fields(row, fields, tag)
            for p in tables[j].find_all("p"):
                if text := p.get_text(" ", strip=True):
                    fields["description"] = f"{fields['description']} {text}".strip() if "description" in fields else text
            j += 1

        schedules: list[dict] = []
        last_index = ""
        if j < len(tables) and tables[j].has_attr("border"):
            for srow in tables[j].find_all("tr")[1:]:
                cols = [c.get_text(strip=True) for c in srow.find_all(["td", "th"])]
                if not cols:
                    continue
                cols += [""] * (7 - len(cols))
                last_index = cols[0] or last_index
                schedules.append({
                    "index": last_index, "type": cols[1], "group": cols[2], "day": cols[3],
                    "time": cols[4], "venue": cols[5], "remark": cols[6],
                })

        courses.append({
            "course_code": cells[0].get_text(strip=True),
            "course_title": _TITLE_JUNK.sub("", cells[1].get_text(strip=True)).strip(),
            "credits": float(credit_m.group(1)) if credit_m else None,
            "fields": fields,
            "schedules": schedules,
        })
        i = j + 1
    return courses


def _extract_fields(row, fields: dict[str, str], tag: str | None) -> str | None:
    """Fold one ``Label: value`` table row into ``fields``; returns the label
    that a following blank-labelled row would continue."""
    texts = [c.get_text(" ", strip=True) for c in row.find_all(["td", "th"])]
    if not texts:
        return tag
    first = texts[0]
    if first in ("", "\xa0"):
        if tag and (cont := " ".join(texts[1:]).strip()):
            fields[tag] = f"{fields[tag]} {cont}".strip() if tag in fields else cont
        return tag
    if ":" not in first:
        return None
    label, _, rest = first.partition(":")
    label = label.strip()
    value = " ".join(p for p in [rest.strip(), *texts[1:]] if p).strip()
    if value:
        fields[label] = f"{fields[label]} {value}".strip() if label in fields else value
    return label


def parse_content_html(html: str) -> list[dict]:
    """Parse AUS_SUBJ_CONT.main_display1: one table per course, with a
    ``code | title | AU`` header row, ``Label: | value`` rows, bold single-cell
    "Not offered as ..." flags and a plain single-cell description."""
    courses: list[dict] = []
    for table in BeautifulSoup(html, "html.parser").find_all("table"):
        rows = table.find_all("tr")
        if not rows:
            continue
        head = rows[0].find_all(["td", "th"])
        if len(head) < 3 or "AU" not in head[-1].get_text(strip=True):
            continue
        code = head[0].get_text(strip=True)
        if not code:
            continue

        fields: dict[str, str] = {}
        description = None
        tag = None
        for row in rows[1:]:
            cells = row.find_all(["td", "th"])
            if not cells:
                continue
            first = cells[0]
            if first.get("colspan") in ("2", "3") or len(cells) == 1:
                text = first.get_text(" ", strip=True)
                if text and first.find("b"):
                    fields[text] = "true"
                elif text:
                    description = text
                tag = None
                continue
            label_raw = first.get_text(strip=True)
            rest = " ".join(c.get_text(" ", strip=True) for c in cells[1:]).strip()
            if not label_raw and tag:
                if rest:
                    fields[tag] = (
                        f"{fields[tag]} {rest}".strip() if tag in fields else rest
                    )
                continue
            if len(cells) < 2 or not label_raw.endswith(":"):
                tag = None
                continue
            tag = label_raw.rstrip(":").strip()
            if rest:
                fields[tag] = f"{fields[tag]} {rest}".strip() if tag in fields else rest

        courses.append({
            "course_code": code,
            "course_title": _TITLE_JUNK.sub("", head[1].get_text(strip=True)).strip(),
            "fields": fields,
            "description": description,
        })
    return courses


# ---------------------------------------------------------------------------
# Exam portal
# ---------------------------------------------------------------------------

_EXAM_ROW = re.compile(r"<tr[^>]*bgcolor=#[0-9A-Fa-f]+>(.*?)</tr>", re.S)
_EXAM_CELL = re.compile(r"<td[^>]*>\s*(.*?)\s*</td>", re.S)
_PLAN_RADIO = re.compile(r'name="p_plan_no"\s+value="(\d+)"\s*/?>\s*([^<]+)', re.S)


def is_exam_plans_page(html: str) -> bool:
    """True for the real exam timetable list page."""
    return (
        "Exam Timetable</h1>" in html
        and "exam_timetable_und" in html
        and "</html>" in html.lower()
    )


def is_exam_page(html: str, acadsem: str) -> bool:
    """True for a real exam timetable page for ``acadsem``."""
    year, sem = acadsem.split(";", 1)
    return (
        f"Semester {sem} Academic Year {year}-{int(year) + 1}" in html
        and "Exam Timetable</h1>" in html
        and "</html>" in html.lower()
    )


def fetch_exam_plans() -> dict[str, int]:
    """``{"AY2026-27 SEM 1": 115, ...}`` — the timetables the portal has released."""
    html = _fetch_page(
        EXAM_PLANS_URL,
        {"p_opt": "1", "p_type": "UE", "bOption": "Next"},
        is_exam_plans_page,
        "exam timetable list",
        referer=EXAM_MAIN_URL,
    )
    return {label.strip(): int(no) for no, label in _PLAN_RADIO.findall(html)}


def fetch_exam_timetable(acadsem: str, plan_no: int | None = None) -> list[list[str]] | None:
    """Rows ``[date, day, time, course, title, duration]`` for a semester's
    undergraduate exam timetable, or ``None`` if the portal hasn't released it.
    Only Semester 1/2 have one; special terms return ``None``.
    """
    year_s, sem = acadsem.split(";", 1)
    if sem not in ("1", "2"):
        return None
    year = int(year_s)
    if plan_no is None:
        label = f"AY{year}-{(year + 1) % 100:02d} SEM {sem}"
        plans = fetch_exam_plans()
        plan_no = plans.get(label)
        if plan_no is None:
            print(f"  exam timetable for {label} not released yet (portal lists: {list(plans) or 'none'})")
            return None
    form = {
        "p_exam_dt": "", "p_start_time": "", "p_dept": "", "p_subj": "", "p_venue": "", "p_matric": "",
        "academic_session": f"Semester {sem} Academic Year {year}-{year + 1}",
        "p_plan_no": plan_no, "p_exam_yr": year, "p_semester": sem, "p_type": "UE", "bOption": "Next",
    }
    html = _fetch_page(EXAM_DETAIL_URL, form, lambda h: is_exam_page(h, acadsem), f"exam timetable {acadsem}")
    rows = [[c.strip() for c in cells[:6]] for cells in map(_EXAM_CELL.findall, _EXAM_ROW.findall(html)) if len(cells) >= 6]
    return rows or None


# ---------------------------------------------------------------------------
# PDFs (www.ntu.edu.sg)
# ---------------------------------------------------------------------------

_CALENDAR_PDF = re.compile(
    r'href="(?P<href>[^"]*ntu-academic-calendar-ay(?P<y>\d{4})-\d{2}-\(semester\)(?P<rest>[^"]*?)\.pdf[^"]*)"',
    re.IGNORECASE,
)


def fetch_calendar_pdf_urls() -> dict[int, dict[str, str | bool]]:
    """``{2026: {"url": ..., "indicative": False}, ...}``: the semester
    calendar PDF the academic calendars page links for each academic year.
    Trimester (graduate) calendars are ignored. A confirmed calendar wins over
    an indicative one for the same year.
    """
    html = _fetch(CALENDAR_PAGE_URL)
    found: dict[int, dict[str, str | bool]] = {}
    for m in _CALENDAR_PDF.finditer(html):
        href = m["href"].replace("&amp;", "&")
        url = href if href.startswith("http") else f"https://www.ntu.edu.sg{href}"
        indicative = "indicative" in m["rest"].lower()
        year = int(m["y"])
        if year not in found or (found[year]["indicative"] and not indicative):
            found[year] = {"url": url, "indicative": indicative}
    if not found:
        raise ValueError("Academic calendars page lists no semester calendar PDF: layout changed or error page.")
    return found


_AU_REQUIREMENTS_LINK = re.compile(r"AU Requirements for Year 1 Students Admitted in AY ?(\d{4})-\d{2}$", re.IGNORECASE)


def fetch_au_requirements_urls() -> dict[int, str]:
    """``{2026: "https://...pdf"}``: the AU requirements PDF the academic
    structure page links for each intake. NTU removes the older ones."""
    found: dict[int, str] = {}
    for link in BeautifulSoup(_fetch(STRUCTURE_PAGE_URL), "html.parser").find_all("a", href=True):
        m = _AU_REQUIREMENTS_LINK.match(" ".join(link.get_text(" ").split()))
        if m:
            found[int(m[1])] = urljoin(STRUCTURE_PAGE_URL, str(link["href"]))
    if not found:
        raise ValueError("Academic structure page lists no AU requirements PDF: layout changed or error page.")
    return found


T = TypeVar("T")


def is_dead_link(e: requests.RequestException) -> bool:
    """A 4xx. A 5xx, retried or not, is an outage."""
    return isinstance(e, requests.HTTPError) and (e.response is None or e.response.status_code < 500)


def download_listed(download: Callable[[], T], page: str) -> T:
    """``download()``, which reads ``page`` and fetches a PDF it links, telling
    a dead link from an outage."""
    try:
        try:
            return download()
        except requests.HTTPError as e:
            if not is_dead_link(e):
                raise
            # The PDF was replaced since the page was read.
            print(f"[Download] {e}; reading the page again")
            return download()
    except requests.RequestException as e:
        if is_dead_link(e):
            raise SystemExit(f"PROBLEM: {page} or the PDF it links is dead: {e}")
        print(f"[Download] NTU's site is down: {e}")
        sys.exit(EXIT_SITE_DOWN)


def fetch_bytes(url: str) -> bytes:
    """Raw GET, for PDFs."""
    r = _session().get(url, timeout=TIMEOUT)
    r.raise_for_status()
    return r.content
