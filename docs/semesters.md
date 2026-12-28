# Current, past and upcoming semesters

| Word | Meaning |
| --- | --- |
| Current semester | The one the site is on: `src/data/api/current-semester.json`. The scraper picks it: the newest published semester, except that a special term waits until Semester 2 exams are over. It changes in a data pull request, not by date. |
| Past, upcoming | Any other semester, before or after the current one. Upcoming is only ever a special term published early. |
| A module's latest offering | The current semester if the module runs now, else the newest semester it is listed in, which is past or upcoming. |

In code, ask `semesterStatus(year, semester)` or `isCurrentSemester(year, semester)` in `src/lib/semester-terms.ts`, and use `CURRENT_SEMESTER` for the current one. Never compare with the newest semester, and never pass an "is current" flag next to a year and semester. `modules.json` rows carry the answer as `isCurrentSemester`, with `latestYear` and `latestSemester` for the latest offering.

"Where are we in the semester today" (teaching week, recess, exams) is a different question, answered by date in `src/lib/semester-now.ts`.

## What each page does

| Where | Current | Past or upcoming |
| --- | --- | --- |
| `/mods` | Listed by default | Only with "all semesters" on: greyed, labelled "Last offered" or "Next offered", links to that semester's page |
| `/mods/CODE` | Shows it, with vacancies and add to timetable | If the module does not run now, shows its latest offering with a note, no vacancies, no add to timetable and no Course structured data |
| `/mods/CODE/YEAR/SEMESTER` | No note | A note that says old or later semester, and whether the module runs now. Canonical to `/mods/CODE` when it reads the same |
| Markdown pages, share images, module JSON | Same rule as the page they belong to | Same rule as the page they belong to |
| Topic and BDE pages, landing counts, search descriptions | Only the current semester | Not shown |
| Articles with `semester: "current"` | The current semester, or the last regular one during a special term | Not shown, except modules the article recommends, labelled "not offered in" |
| Timetable, generator, class change checks, calendar export, vacancies | Only the current semester | A saved plan remembers its semester and shows a notice when that is no longer the current one |
| `/exams` | Opens on the newest semester with exams | Only from the same academic year, so Semester 1 exams stay listed once Semester 2's are out |
| MCP and WebMCP tools | The default | `year` and `semester`, or `currentSemesterOnly: false`, reach the others |
| Sitemap | Listed | `/mods/CODE` always. `/mods/CODE/YEAR/SEMESTER` by calendar date: `src/lib/sitemap-policy.ts` |
