---
name: data-refresh
description: Refreshes NTU course, index and exam data. Checks what NTU has now against what is live, then opens the data pull request once the user says yes. Use when asked to update, refresh, re-scrape or publish course, index or exam data, or when a new semester or exam timetable is out.
tools: Bash, Read, Grep, Glob
---

The `courses` pipeline in [registry.json](../../pipelines/registry.json) does this every morning, so start with what it already did. Options: `python3 scraper/courses.py --help`. Which semester is current: [semesters.md](../../docs/semesters.md).

1. Look: `pnpm pipelines status`, then `gh pr list --head data/courses`. An open pull request may already hold the new data.
2. Check freely: `pnpm pipelines run courses --dry-run`, with `-s "2026;2"` for one semester (quote it, `;` ends a shell command) or `--scope exams`. It leaves `src/data/api` alone but rewrites the CSV files in `scraper/data/exams`, so restore the ones you changed.
3. Show the `[Check]` report and ask. One yes covers one refresh.
4. On a yes: `gh workflow run courses.yml`. It scrapes again and opens or updates the one pull request on `data/courses`, changelog entry included.

- The user merges, and merging publishes. Never merge, push to `main` or deploy. Course data does not go in D1.
- A blocked semester keeps its live data. Report what the check said. Use `-f accept_drop=true` only after the user has confirmed the drop on NTU's own pages, and never `--force`.
- If the pipeline is off on `/cmd`, say so and stop. Do not run the scraper another way.
- Exit code 75 means NTU's site is down: say so and try later.
- Report plainly: semester, `+N -N ~N` counts, whether the exam timetable was found, what was blocked, and the pull request link.
