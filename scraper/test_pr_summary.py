"""Smallest check that fails if pr_summary.py link scanning breaks. Run: python3 test_pr_summary.py"""

import pr_summary

text = (
    "[a](/mods/BS3355) [b](/mods/BS3356/2025/2) [c](/mods/HC7006/2019/S) "
    "[d](/mods/BS4206) [e](/mods/BS3355extra) [f](/mods/CE1000/2025/T)"
)
assert pr_summary.linked_codes(text) == {"BS3355", "BS3356", "HC7006", "BS4206", "CE1000"}
assert pr_summary.MODULE_RE.findall("[x](/mods/BS3355/2025/2)") == ["BS3355"]
assert pr_summary.MODULE_RE.findall("[x](/mods/BS3355#top)") == ["BS3355"]
assert pr_summary.linked_codes("no links here") == set()
assert pr_summary.title([("2026", "S"), ("2026", "2")], None) == (
    "chore(data): refresh AY2026 Special Term and AY2026 S2 course data (automated)"
)
assert pr_summary.title([], ("2026;2", "2026;S")) == (
    "chore(data): open the site on AY2026 Special Term (automated)"
)
assert pr_summary.left_out([{"semester": "2026;2", "status": "ok", "detail": ""}]) == ""
warning = pr_summary.left_out(
    [
        {"semester": "2026;2", "status": "ok", "detail": ""},
        {"semester": "2026;S", "status": "blocked", "detail": "0 courses"},
    ]
)
assert "AY2026 Special Term: the check blocked its new data. 0 courses" in warning
assert "S2" not in warning
exams_warning = pr_summary.left_out(
    [
        {"semester": "2026;2", "status": "ok", "detail": ""},
        {"semester": "2026;2", "status": "exams-down", "detail": "exam timetable: boom"},
        {"semester": "2026;S", "status": "exams-gone", "detail": "NTU no longer lists this exam timetable, so the last one is kept"},
    ]
)
assert "Not in this pull request" not in exams_warning
assert "> The exam timetable could not be refreshed, so the last good one is kept:" in exams_warning
assert "AY2026 Semester 2" in exams_warning and "boom" in exams_warning
assert "AY2026 Special Term" in exams_warning
mixed = pr_summary.left_out(
    [
        {"semester": "2026;2", "status": "exams-down", "detail": "exam timetable: boom"},
        {"semester": "2026;S", "status": "blocked", "detail": "0 courses"},
    ]
)
assert "> Not in this pull request, so the live data stays as it is:" in mixed
assert "> The exam timetable could not be refreshed, so the last good one is kept:" in mixed
assert "AY2026 Special Term: the check blocked its new data. 0 courses" in mixed
assert "AY2026 Semester 2" in mixed
print("ok")
