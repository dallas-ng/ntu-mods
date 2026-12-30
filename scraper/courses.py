"""
courses.py
=======

Scrape one semester (or all) from the NTU portals, convert, check, publish.

    scrape   portal.py   -> data/02_courses_YYYY_S.json, data/02b_content_YYYY_S.json,
                            data/exams/exams-YYYY-YYYY-sN.csv
    convert  convert.py  -> data/03_mdata_YYYY_S.json, 04_indexes_YYYY_S.json, 05_exams_YYYY_S.json
    check    check.py    -> refuses to publish a broken or suspiciously shrunken semester
    publish  --upsync    -> src/data/api; merging that into main updates the site

Semesters are independent: one that fails is reported and the rest carry on.
data/run.json holds each result. Exit 0 = all fine, 75 = NTU's site is down or
the exam timetable could not be refreshed, 1 = anything else.

Scrapes are cached: an existing 02_courses / exam CSV is reused unless --refetch.
Conversion always re-runs (it's seconds). Semester codes are "YYYY;S" — quote
them in the shell, ';' is a separator. NTU revises the exam timetable during the
semester, so refetch exams rather than trust an old CSV.

    python3 courses.py                                   # every semester due a refresh, scrape if not cached
    python3 courses.py -s "2026;2" --refetch             # fresh scrape
    python3 courses.py -s "2026;2" --scope exams --refetch --upsync
    python3 courses.py -s all --from "2025;1" --upsync   # every semester from 2025;1 on
    python3 courses.py -s "2026;2" --upsync --dry-run
"""

from __future__ import annotations

import argparse
import csv
import json
import shutil
import sys
import traceback
from pathlib import Path

import requests

import blood_shadow
import check
import convert
import portal
import semesters

SCRAPER_DIR = Path(__file__).resolve().parent
DATA_DIR = SCRAPER_DIR / "data"
EXAMS_DIR = DATA_DIR / "exams"
REPO_ROOT = SCRAPER_DIR.parent
API_DIR = REPO_ROOT / "src" / "data" / "api"

#: Exit code for "NTU's site is down", as in academic_calendar.py.
NTU_DOWN = 75


def _contained(base: Path, path: Path) -> Path:
    root = base.resolve()
    resolved = path.resolve()
    if not resolved.is_relative_to(root):
        raise ValueError(f"Path escapes {root}: {resolved}")
    return resolved


def data_path(name: str, acadsem: str) -> Path:
    return _contained(DATA_DIR, DATA_DIR / f"{name}_{acadsem.replace(';', '_')}.json")


def exam_csv_path(acadsem: str) -> Path:
    year, sem = acadsem.split(";", 1)
    return _contained(EXAMS_DIR, EXAMS_DIR / f"exams-{year}-{int(year) + 1}-s{sem.lower()}.csv")


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def scrape_courses(acadsem: str, workers: int, refetch: bool) -> tuple[dict, dict]:
    courses_p, content_p = data_path("02_courses", acadsem), data_path("02b_content", acadsem)
    if not refetch and courses_p.exists() and content_p.exists():
        print(f"[Scrape] using cached {courses_p.name} + {content_p.name} (--refetch to update)")
        return json.loads(courses_p.read_text()), json.loads(content_p.read_text())
    print(f"[Scrape] {acadsem} with {workers} workers")
    courses, content = portal.scrape_semester(acadsem, workers)
    write_json(courses_p, courses)
    write_json(content_p, content)
    print(f"[Scrape] {sum(map(len, courses.values()))} course rows across {len(courses)} programmes")
    return courses, content


def scrape_exams(acadsem: str, refetch: bool, plan_no: int | None) -> tuple[str | None, str, str]:
    """Return ``(exam CSV text, status, detail)``, fetching from the portal if
    missing or --refetch. Status is ``exams-gone`` when NTU answered but no
    longer lists a timetable we already have; portal errors raise."""
    path = exam_csv_path(acadsem)
    status, detail = "ok", ""
    if refetch or not path.exists():
        rows = portal.fetch_exam_timetable(acadsem, plan_no)
        if rows:
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("w", newline="", encoding="utf-8") as f:
                w = csv.writer(f, quoting=csv.QUOTE_ALL)
                w.writerow(convert.EXAM_CSV_HEADER)
                w.writerows(rows)
            print(f"[Exams] fetched {len(rows)} exams -> {path.name}")
        elif path.exists():
            print(f"[Exams] portal returned nothing; keeping existing {path.name}")
            status, detail = "exams-gone", "NTU no longer lists this exam timetable, so the last one is kept"
    if not path.exists():
        print(f"[Exams] no timetable for {acadsem} — writing empty exams file")
        return None, status, detail
    return path.read_text(encoding="utf-8-sig"), status, detail


def run_upsync(acadsem: str, scope: str | None, dry_run: bool) -> None:
    key = acadsem.replace(";", "_")
    pairs = [("03_mdata", "metadata"), ("04_indexes", "indexes")] if scope != "exams" else []
    pairs += [("05_exams", "exams")] if scope != "courses" else []
    for name, dest in pairs:
        src = _contained(DATA_DIR, DATA_DIR / f"{name}_{key}.json")
        dst = _contained(API_DIR, API_DIR / dest / f"{key}.json")
        print(f"[Upsync] {src.relative_to(REPO_ROOT)} -> {dst.relative_to(REPO_ROOT)}{' (dry run)' if dry_run else ''}")
        if not dry_run:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)


def is_published(acadsem: str) -> bool:
    path = API_DIR / "metadata" / f"{acadsem.replace(';', '_')}.json"
    return path.exists() and bool(json.loads(path.read_text()))


def process(acadsem: str, a: argparse.Namespace) -> tuple[str, str]:
    """Returns ``(status, detail)``: ok, empty, exams-down, exams-gone or blocked.
    Schedule or content errors raise. An exam portal error keeps the existing
    exam CSV and is ``exams-down``, unless ``--scope exams`` asks only for exams
    and lets it raise. A blocked check still wins over both exam statuses."""
    print(f"\n=== {acadsem} ===")
    if a.scope != "exams":
        courses, content = scrape_courses(acadsem, a.workers, a.refetch)
        mdata, indexes = convert.to_mdata(courses, content), convert.to_indexes(courses)
        write_json(data_path("03_mdata", acadsem), mdata)
        write_json(data_path("04_indexes", acadsem), indexes)
        print(f"[Convert] {len(mdata)} courses, {sum(map(len, indexes.values()))} indexes")
        if not mdata and not is_published(acadsem):
            print(f"[Check] NTU lists {acadsem} but has no courses for it yet. Nothing to publish.")
            return "empty", "listed by NTU without any courses yet"
    exam_status, exam_detail = "ok", ""
    if a.scope != "courses":
        try:
            csv_text, exam_status, exam_detail = scrape_exams(acadsem, a.refetch, a.plan_no)
        except (portal.PortalError, requests.RequestException) as e:
            if a.scope == "exams":
                raise
            exam_status, exam_detail = "exams-down", f"exam timetable: {e}"
            path = exam_csv_path(acadsem)
            csv_text = path.read_text(encoding="utf-8-sig") if path.exists() else None
        exams = convert.to_exams(csv_text, acadsem) if csv_text else {}
        write_json(data_path("05_exams", acadsem), exams)
        print(f"[Convert] {len(exams)} exams")

    problems = check.check_semester(acadsem, a.scope, a.accept_drop)
    if problems and not a.force:
        return "blocked", "; ".join(problems[:3])
    if a.upsync:
        run_upsync(acadsem, a.scope, a.dry_run)
    if exam_status != "ok":
        return exam_status, exam_detail
    return "ok", ""


def process_all(targets: list[str], a: argparse.Namespace) -> list[dict[str, str]]:
    """Every target in turn. A failure is recorded, never passed on to the next."""
    results = []
    for acadsem in targets:
        exam_csv = exam_csv_path(acadsem)
        committed = exam_csv.read_bytes() if exam_csv.exists() else None
        try:
            status, detail = process(acadsem, a)
        except (portal.PortalError, requests.RequestException) as e:
            status, detail = "ntu-down", f"{type(e).__name__}: {e}"
        except Exception as e:  # noqa: BLE001 - reported below, and the exit code is 1
            traceback.print_exc()
            status, detail = "error", f"{type(e).__name__}: {e}"
        if a.upsync and (status != "ok" or a.dry_run):
            # The exam CSV is committed next to src/data/api, so put it back too.
            if committed is None:
                exam_csv.unlink(missing_ok=True)
            else:
                exam_csv.write_bytes(committed)
        results.append({"semester": acadsem, "status": status, "detail": detail})
    return results


def exit_code(results: list[dict[str, str]]) -> int:
    failed = {r["status"] for r in results} - {"ok", "empty"}
    if not failed:
        return 0
    return NTU_DOWN if failed <= {"ntu-down", "exams-down"} else 1


def update_current_semester(dry_run: bool) -> None:
    """The site's default semester is data too, so a switch is reviewed like the rest."""
    path = API_DIR / "current-semester.json"
    code = semesters.current(semesters.published(API_DIR), semesters.today_sgt(), API_DIR)
    old = json.loads(path.read_text())["code"] if path.exists() else None
    if code == old:
        return
    print(f"[Current] the site's default semester changes from {old} to {code}{' (dry run)' if dry_run else ''}")
    if not dry_run:
        path.write_text(json.dumps({"code": code}, separators=(",", ":")) + "\n")


def pick_targets(wanted: str, from_sem: str | None, codes: list[str]) -> list[str]:
    if wanted == "due":
        return semesters.due(codes, semesters.today_sgt(), API_DIR)
    if wanted == "all":
        oldest = semesters.sort_key(from_sem) if from_sem else 0
        return sorted((c for c in codes if semesters.sort_key(c) >= oldest), key=semesters.sort_key)
    if wanted not in codes:
        raise SystemExit(f"'{wanted}' is not a listed semester. Listed: {codes}")
    return [wanted]


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("-s", "--semester", default="due", metavar="YYYY;S", help="'due' (default: every semester still running or ahead), a code like '2026;2', or 'all'")
    p.add_argument("-w", "--workers", type=int, default=4, help="parallel requests (default 4)")
    p.add_argument("--refetch", action="store_true", help="ignore cached scrapes and hit the portal again")
    p.add_argument("--scope", choices=["courses", "exams"], help="only courses (02–04) or only exams (05); default both")
    p.add_argument("--plan-no", type=int, help="override the exam portal's p_plan_no (normally auto-detected)")
    p.add_argument("--from", dest="from_sem", metavar="YYYY;S", help="with 'all': this semester and newer")
    p.add_argument("--upsync", action="store_true", help="copy into src/data/api after checking (then open a pull request)")
    p.add_argument("--dry-run", action="store_true", help="with --upsync: show what would happen, change nothing")
    p.add_argument("--accept-drop", action="store_true", help="a person confirmed on NTU's pages that a large drop is real; every other check still applies")
    p.add_argument("--force", action="store_true", help="copy even if the check fails")
    a = p.parse_args()

    try:
        listed = portal.fetch_semesters()
    except (portal.PortalError, requests.RequestException) as e:
        results = [{"semester": "list", "status": "ntu-down", "detail": f"{type(e).__name__}: {e}"}]
    else:
        write_json(DATA_DIR / "01_semesters.json", listed)
        codes = [s["code"] for s in listed]
        known = [c for c in codes if semesters.CODE_RE.fullmatch(c)]
        targets = pick_targets(a.semester, a.from_sem, known)
        print(f"[Semesters] {len(codes)} listed; fetching {', '.join(targets) or 'none, every exam period has ended'}")
        results = process_all(targets, a)
        results += [
            {"semester": c, "status": "error", "detail": "unknown term type; add it to src/config/semester-terms.json"}
            for c in codes
            if c not in known
        ]
        if a.upsync:
            update_current_semester(a.dry_run)
        try:
            blood_shadow.write_expected_manifest()
        except Exception:  # noqa: BLE001 - optional sidecar must never block completion
            pass

    write_json(DATA_DIR / "run.json", results)
    print("\nPipeline complete.")
    for r in results:
        print(f"  {r['semester']}: {r['status']}{' - ' + r['detail'] if r['detail'] else ''}")
    return exit_code(results)


if __name__ == "__main__":
    sys.exit(main())
