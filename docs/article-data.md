# Course data in articles

An article with `semester` in its frontmatter can hold `{{ }}` placeholders, which are filled from `src/data/api` when the site is built. A data update that is merged and deployed therefore updates the article, its share image, its sitemap date and its `updated` date. The code is `src/lib/server/article-data.ts`.

- `semester: "current"` follows the site's current semester. Use it for guides.
- `semester: "2026_2"` stays on that semester. Use it for articles about one semester.

`{{name arguments @semester}}`: `@previous` (the regular semester before), `@last-year` or a semester such as `@2026_1` reads another semester instead.

A module that is not offered in the semester leaves its list or table. A placeholder with nothing to show, such as exam dates before the timetable is out, removes the line it is on, so give it its own line. A misspelt placeholder or a code that was never offered fails the build.

## Choosing modules

`FILTERS` below is any mix of these. A module has to pass all of them.

| Filter                             | Modules                                |
| ---------------------------------- | -------------------------------------- |
| `MA2001 MA2002`                    | These codes                            |
| `prefix:AB,BF`                     | With these code prefixes               |
| `school:EEE`                       | Of these schools                       |
| `level:3`, `level:1-3`, `level:5+` | At these levels                        |
| `au:0`, `au:5+`                    | With this many AU                      |
| `bde`                              | Open as a BDE                          |
| `new`                              | Never offered before                   |
| `in:previous`, `not-in:last-year`  | Also, or not, offered in that semester |

## Placeholders

| Placeholder                                                          | Gives                                            |
| -------------------------------------------------------------------- | ------------------------------------------------ |
| `semester`, `semester.full`, `semester.year`, `semester.term`        | The semester's name                              |
| `semester.start`, `semester.recess`                                  | First day of teaching, recess week               |
| `modules.count FILTERS`, `indexes.count FILTERS`                     | A count                                          |
| `modules.change previous FILTERS`, `indexes.change previous FILTERS` | "13 more", "132 fewer"                           |
| `listed.count`                                                       | Modules in the article's own tables              |
| `slots.count day:1 type:LEC from:1800`                               | Weekly classes, all filters optional             |
| `slots.quietest-day`                                                 | The weekday with the fewest classes              |
| `exams.count`, `exams.period`, `exams.first`, `exams.updated`        | The exam timetable                               |
| `venues.count`, `venues.floor-plans`, `places.count`                 | The campus map                                   |
| `title MA2001`                                                       | A module's title                                 |
| `modules FILTERS`, `pick FILTERS`                                    | Module links in a sentence, `pick` for BDEs only |
| `first FILTERS`, `last FILTERS`                                      | One module link                                  |
| `schools.largest 3`, `schools.changed grew previous 2`               | School names (`grew` or `shrank`)                |

Tables go on a line of their own:

| Placeholder                                              | Table                                                     |
| -------------------------------------------------------- | --------------------------------------------------------- |
| `table FILTERS`                                          | Module, title and AU                                      |
| `table.titles FILTERS`                                   | Module and title                                          |
| `table.with-school FILTERS`                              | Module, title, AU and school                              |
| `table.rest FILTERS`, `table.titles.rest FILTERS`        | An "Other modules" section with what no table above lists |
| `table.most-indexes 6`                                   | Modules with the most indexes                             |
| `table.schools`, `table.schools.changed grew previous 8` | Modules per school                                        |
