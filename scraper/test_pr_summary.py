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
print("ok")
