/**
 * Fills the course data into articles at build time, so an article is right as
 * soon as a data update is published.
 *
 * `semester: "current"` in the frontmatter follows the site's semester, except
 * into a special term, and "2026_2" stays on that one. `{{name arguments
 *
 * @semester}}` is then one of the `fillers` below, with `moduleTest` filters
 * and module codes as arguments: `{{table prefix:MA level:1-3 au:3}}`,
 * `{{modules.count bde @previous}}`, `{{modules.change previous school:EEE}}`.
 * A module not offered that semester is left out, except from `pick` and
 * `table.picks`. Those are for modules an article recommends: they always show,
 * with a note when not offered, and the article keeps its author's `updated`.
 *
 * Everything that reads an article's Markdown reads it through `fillArticle`:
 * the pages, the sitemap and the share images.
 */
import VENUES from "@/data/venues/venues.json"
import { getSemesterCalendar } from "@/lib/academic-calendar"
import { toIsoDate } from "@/lib/academic-calendar-events"
import { formatRange } from "@/lib/calendar-format"
import {
  compareCodePoints,
  dayName,
  formatAu,
  formatCount,
  formatLongDate,
  MONTHS,
  parseDisplayDateUtc
} from "@/lib/format"
import { getIndexType } from "@/lib/get-index-type"
import { escapeMarkdown, markdownTable } from "@/lib/markdown/format"
import {
  getModuleLevel,
  getModulePrefix,
  MODULE_CODE_RE
} from "@/lib/module-code"
import { INDEX_TYPES, MODULE_FACULTY } from "@/lib/module-constants"
import { isBde } from "@/lib/module-labels"
import { getModuleUrl } from "@/lib/module-url"
import { parseTimeNumber } from "@/lib/parse-time"
import {
  CURRENT_SEMESTER,
  parseSem,
  parseSemesterCode,
  type SemesterKey,
  semKey,
  termNameLong
} from "@/lib/semester-terms"
import {
  formatAcademicYear,
  formatAcademicYearSlash,
  formatSemesterSlash,
  isSpecialTermCode
} from "@/lib/semesters"
import { getAutomatedDataUpdates } from "@/lib/server/data-updates"
import * as json from "@/lib/server/db/json-source"
import type { DbModule } from "@/lib/server/db/types"

/** What a placeholder becomes. Null leaves out the whole line it is on. */
type Fill = string | null

interface Slot {
  type: IndexType
  day: number
  start: number
}

const memo = <T>(make: (sem: string) => T) => {
  const made = new Map<string, T>()
  return (sem: string): T => {
    if (!made.has(sem)) made.set(sem, make(sem))
    return made.get(sem)!
  }
}

/** The semester's modules, by code in code order. */
const modulesOf = memo((sem) => {
  const { year, semester } = parseSem(sem)
  const modules = Object.values(json.getAllModuleMetadata(year, semester))
  return new Map(
    modules
      .sort((a, b) => compareCodePoints(a.code, b.code))
      .map((m) => [m.code, m])
  )
})

/** A class once per index, type, day and time, however many rooms or weeks. */
const slotsOf = memo((sem) => {
  const slots = new Map<string, Slot>()
  for (const [code, indexes] of Object.entries(json.readIndexes(sem)))
    for (const [index, classes] of Object.entries(indexes))
      for (const slot of classes)
        slots.set([code, index, slot.type, slot.day, slot.time].join("|"), {
          type: getIndexType(slot.type),
          day: slot.day ?? 0,
          start: parseTimeNumber(slot).startTime
        })
  return [...slots.values()]
})

const indexCount = (sem: string, code: string) =>
  Object.keys(json.readIndexes(sem)[code] ?? {}).length

const examDates = memo((sem) =>
  Object.values(json.readExams(sem))
    .map(({ date }) => parseDisplayDateUtc(date))
    .filter((ms) => !Number.isNaN(ms))
    .sort((a, b) => a - b)
    .map((ms) => toIsoDate(new Date(ms)))
)

/** "previous", "last-year" or "2026_1", seen from the article's semester. */
function resolveSemester(name: string, from: SemesterKey): string {
  if (name === "last-year")
    return resolveSemester(
      semKey(String(Number(from.year) - 1), from.semester),
      from
    )
  if (name === "previous") {
    const [previous] = json
      .semestersWithOfferings()
      .filter((s) => s.sortKey < from.sortKey && !isSpecialTermCode(s.semester))
      .sort((a, b) => b.sortKey - a.sortKey)
    if (previous) return previous.sem
  }
  if (parseSemesterCode(name) && modulesOf(name).size) return name
  throw new Error(`no semester called "${name}"`)
}

/** What "current" means: a special term has too few modules to write about. */
export const articleSemester = (current: SemesterKey): SemesterKey =>
  isSpecialTermCode(current.semester)
    ? parseSem(resolveSemester("previous", current))
    : current

/** "1-3", "5+" or "4". */
function inRange(range: string, value: number): boolean {
  const [, low, plus, high] =
    /^(\d+(?:\.\d+)?)(?:(\+)|-(\d+(?:\.\d+)?))?$/.exec(range) ?? []
  if (low === undefined) throw new Error(`"${range}" is not a range`)
  if (plus) return value >= Number(low)
  return value >= Number(low) && value <= Number(high ?? low)
}

/** Every code prefix in any semester, to catch a misspelt one. */
const prefixes = memo(
  () => new Set(json.latestOfferings().map(({ code }) => getModulePrefix(code)))
)

/** Throws unless the filter's every value is one the data knows. */
function check(filter: string, values: string[], ok: (v: string) => boolean) {
  const wrong = values.find((value) => !ok(value))
  if (wrong !== undefined) throw new Error(`"${wrong}" in ${filter} is unknown`)
}

type Test = (module: DbModule) => boolean

function moduleTest(filter: string, sem: string): Test {
  const [name, value] = filter.split(":")
  if (value === undefined) {
    if (name === "bde") return isBde
    if (name === "new") {
      const { sortKey } = parseSem(sem)
      return (m) =>
        !json.getModuleSemesters(m.code).some((s) => s.sortKey < sortKey)
    }
  } else {
    const values = value.split(",")
    if (name === "prefix") {
      check(filter, values, (prefix) => prefixes("").has(prefix))
      return (m) => values.includes(getModulePrefix(m.code))
    }
    if (name === "school") {
      check(filter, values, (school) => Object.hasOwn(MODULE_FACULTY, school))
      return (m) => values.includes(m.faculty || "OTHERS")
    }
    if (name === "level")
      return (m) => inRange(value, Number(getModuleLevel(m.code)))
    if (name === "au") return (m) => inRange(value, m.au)
    if (name === "in" || name === "not-in") {
      const other = modulesOf(resolveSemester(value, parseSem(sem)))
      return (m) => other.has(m.code) === (name === "in")
    }
  }
  throw new Error(
    `no filter called "${filter}", only bde, new, prefix:, school:, level:, au:, in: and not-in:`
  )
}

function known(code: string) {
  if (!json.getModuleSemesters(code).length)
    throw new Error(`${code} has never been offered`)
  return code
}

/** The semester's modules that pass every filter, from the codes if any. */
function select(args: string[], sem: string): DbModule[] {
  const codes = new Set(
    args.filter((arg) => MODULE_CODE_RE.test(arg)).map(known)
  )
  const tests = args
    .filter((arg) => !MODULE_CODE_RE.test(arg))
    .map((filter) => moduleTest(filter, sem))
  return [...modulesOf(sem).values()].filter(
    (m) => (!codes.size || codes.has(m.code)) && tests.every((test) => test(m))
  )
}

function selectSlots(args: string[], sem: string): Slot[] {
  for (const arg of args)
    if (!SLOT_FILTER.test(arg)) throw new Error(`no class filter "${arg}"`)
  return slotsOf(sem).filter((slot) =>
    args.every((arg) => {
      const [name, value] = arg.split(":")
      if (name === "day") return slot.day === Number(value)
      if (name === "type") return slot.type === value
      return slot.start >= Number(value)
    })
  )
}

/** A recommended module, whether or not it runs that semester. */
function pickOf(code: string, sem: string) {
  const running = modulesOf(sem).get(known(code))
  const { title } =
    running ?? modulesOf(json.getModuleSemesters(code)[0].sem).get(code)!
  const { year, semester } = parseSem(sem)
  const term = formatSemesterSlash(year, semester)
  const note = !running
    ? ` (not offered in ${term})`
    : isBde(running)
      ? ""
      : ` (not a BDE in ${term})`
  return { code, title, note }
}

const codeLink = (code: string) => `[${code}](${getModuleUrl(code)})`

const titleLink = ({ code, title }: Pick<DbModule, "code" | "title">) =>
  `[${code} ${escapeMarkdown(title)}](${getModuleUrl(code)})`

const listNames = (names: string[]) =>
  new Intl.ListFormat("en-GB").format(names)

const nameOf = (school: ModuleFaculty | "" | undefined) =>
  MODULE_FACULTY[school || "OTHERS"]

/** Modules per school, largest first. */
const schoolsOf = memo((sem) => {
  const counts = new Map<ModuleFaculty, number>()
  for (const { faculty } of modulesOf(sem).values())
    if (faculty) counts.set(faculty, (counts.get(faculty) ?? 0) + 1)
  return [...counts]
    .map(([school, count]) => ({ school, name: nameOf(school), count }))
    .sort((a, b) => b.count - a.count || compareCodePoints(a.name, b.name))
})

/** Schools whose count went up ("grew") or down, biggest change first. */
function schoolChanges(way: string, sem: string, from: string) {
  const now = new Map(schoolsOf(sem).map((s) => [s.school, s]))
  const before = new Map(schoolsOf(from).map((s) => [s.school, s]))
  const sign = way === "grew" ? 1 : -1
  return [...new Set([...now.keys(), ...before.keys()])]
    .map((school) => {
      const count = now.get(school)?.count ?? 0
      const was = before.get(school)?.count ?? 0
      return { school, name: nameOf(school), count, was }
    })
    .map((row) => ({ ...row, change: row.count - row.was }))
    .filter(({ change }) => change * sign > 0)
    .sort((a, b) => (b.change - a.change) * sign || b.count - a.count)
}

/** 13 -> "13 more", -132 -> "132 fewer". */
const difference = (change: number) =>
  change === 0
    ? "the same number of"
    : `${formatCount(Math.abs(change))} ${change > 0 ? "more" : "fewer"}`

/** What the article shows, to tell which data updates changed it. */
interface Uses {
  courses: Set<string>
  timetables: boolean
  exams: boolean
  picks: boolean
}

type Filler = (args: string[], sem: string) => Fill

const SLOT_FILTER = new RegExp(
  `^(day:[0-7]|type:(${INDEX_TYPES.join("|")})|from:\\d{4})$`
)

const PICKS = /^(pick|table\.picks)$/

/** What follows each name that does not take module filters. */
const ARGUMENTS: [names: RegExp, args: RegExp, hint: string][] = [
  [
    /^(semester|exams|venues|places|listed|table\.schools$|slots\.quietest)/,
    /^$/,
    "nothing"
  ],
  [/^(table\.most-indexes|schools\.largest)$/, /^[1-9]\d*$/, "a number"],
  [
    /schools\.changed$/,
    /^(grew|shrank) \S+ [1-9]\d*$/,
    '"grew" or "shrank", a semester and a number'
  ],
  [/^(modules|indexes)\.change$/, /^\S+/, "a semester, then filters"],
  [PICKS, /^\S+/, "module codes"]
]

/** Placeholders about the article itself, which has one semester. */
const OWN_SEMESTER = /^(listed\.count|table\.(titles\.)?rest)$/

function checkCall(key: string, args: string[], at: string | undefined) {
  for (const [names, pattern, hint] of ARGUMENTS)
    if (names.test(key) && !pattern.test(args.join(" ")))
      throw new Error(`takes ${hint}`)
  if (at && OWN_SEMESTER.test(key)) throw new Error("takes no @semester")
}

const PLACEHOLDER = /(?<!\{)\{\{\s*([^{}]*?)\s*\}\}(?!\})/g

function createFillers(own: SemesterKey, body: string) {
  const uses: Uses = {
    courses: new Set(),
    timetables: false,
    exams: false,
    picks: false
  }
  const used = (modules: DbModule[]) => {
    for (const { code } of modules) uses.courses.add(code)
    return modules
  }
  const modules = (args: string[], sem: string) => used(select(args, sem))
  const picks = (codes: string[], sem: string) => {
    uses.picks = true
    return codes.map((code) => pickOf(code, sem))
  }
  const slots = (args: string[], sem: string) => {
    uses.timetables = true
    return selectSlots(args, sem)
  }
  const exams = (sem: string) => {
    uses.exams = true
    return examDates(sem)
  }

  // Every module in the article's tables, for the rest table and the total.
  const listed = new Set<string>()
  const restFilters: string[][] = []
  for (const [, call] of body.matchAll(PLACEHOLDER)) {
    const [name, ...args] = call.split(/\s+/)
    if (args.some((arg) => arg.startsWith("@"))) continue
    if (name === "table" || name === "table.titles")
      for (const { code } of select(args, own.sem)) listed.add(code)
    if (name === "table.rest" || name === "table.titles.rest")
      restFilters.push(args)
  }
  const rest = (args: string[]) =>
    modules(args, own.sem).filter(({ code }) => !listed.has(code))
  const listedCount = new Set([
    ...listed,
    ...restFilters.flatMap((args) => rest(args).map(({ code }) => code))
  ]).size

  const noneRun = `No modules in this group run in ${formatSemesterSlash(own.year, own.semester)}.`
  const moduleTable = (list: DbModule[], titlesOnly = false) =>
    list.length
      ? markdownTable(
          titlesOnly ? ["Module", "Title"] : ["Module", "Title", "AU"],
          list.map((m) => [
            codeLink(m.code),
            m.title,
            ...(titlesOnly ? [] : [formatAu(m.au)])
          ]),
          { formattedColumns: [0] }
        )
      : noneRun
  const restTable = (list: DbModule[], titlesOnly = false) =>
    list.length ? `## Other modules\n\n${moduleTable(list, titlesOnly)}` : null

  const change =
    (count: (args: string[], sem: string) => number): Filler =>
    ([from, ...args], sem) =>
      difference(
        count(args, sem) - count(args, resolveSemester(from, parseSem(sem)))
      )
  const moduleCount = (args: string[], sem: string) => modules(args, sem).length
  const indexTotal = (args: string[], sem: string) => {
    uses.timetables = true
    return select(args, sem).reduce((n, m) => n + indexCount(sem, m.code), 0)
  }

  const fillers: Record<string, Filler> = {
    semester: (_, sem) => {
      const { year, semester } = parseSem(sem)
      return formatSemesterSlash(year, semester)
    },
    "semester.full": (_, sem) => {
      const { year, semester } = parseSem(sem)
      return `${formatAcademicYear(year, "full")} ${termNameLong(semester)}`
    },
    "semester.year": (_, sem) => formatAcademicYearSlash(parseSem(sem).year),
    "semester.start": (_, sem) => {
      const start = getSemesterCalendar(parseSem(sem).code)?.teachingWeeks["1"]
      return start ? formatLongDate(start) : null
    },
    "semester.recess": (_, sem) => {
      const recess = getSemesterCalendar(parseSem(sem).code)?.recess
      return recess ? formatRange(recess.start, recess.end, MONTHS) : null
    },

    "modules.count": (args, sem) => formatCount(moduleCount(args, sem)),
    "modules.change": change(moduleCount),
    "indexes.count": (args, sem) => formatCount(indexTotal(args, sem)),
    "indexes.change": change(indexTotal),
    "listed.count": () => formatCount(listedCount),
    "slots.count": (args, sem) => formatCount(slots(args, sem).length),
    "slots.quietest-day": (_, sem) => {
      const days = [1, 2, 3, 4, 5].map((day) => ({
        day,
        count: slots([`day:${day}`], sem).length
      }))
      return dayName(days.sort((a, b) => a.count - b.count)[0].day)
    },

    // Null before the exam timetable is out, which leaves the sentence out.
    "exams.count": (_, sem) =>
      exams(sem).length
        ? formatCount(Object.keys(json.readExams(sem)).length)
        : null,
    "exams.period": (_, sem) => {
      const dates = exams(sem)
      return dates.length ? formatRange(dates[0], dates.at(-1)!, MONTHS) : null
    },
    "exams.first": (_, sem) => {
      const [first] = exams(sem)
      return first ? formatLongDate(first) : null
    },
    "exams.updated": (_, sem) => {
      const { code } = parseSem(sem)
      const update = getAutomatedDataUpdates().find(
        ({ semesters, items }) =>
          semesters.includes(code) && items.some(({ kind }) => kind === "exams")
      )
      return update ? formatLongDate(update.date) : null
    },

    "venues.count": () => formatCount(Object.keys(VENUES.venues).length),
    "venues.floor-plans": () =>
      formatCount(VENUES.buildings.filter(({ indoor }) => indoor).length),
    "places.count": () => formatCount(VENUES.landmarks.length),

    // Links to modules that run this semester, or to the ones recommended.
    modules: (args, sem) =>
      modules(args, sem).map(titleLink).join(", ") || null,
    pick: (codes, sem) =>
      picks(codes, sem)
        .map((pick) => titleLink(pick) + pick.note)
        .join(", "),
    first: (args, sem) => codeLinkWithTitle(modules(args, sem)[0]),
    last: (args, sem) => codeLinkWithTitle(modules(args, sem).at(-1)),

    table: (args, sem) => moduleTable(modules(args, sem)),
    "table.titles": (args, sem) => moduleTable(modules(args, sem), true),
    "table.picks": (codes, sem) =>
      markdownTable(
        ["Module", "Title"],
        picks(codes, sem).map(({ code, title, note }) => [
          codeLink(code),
          title + note
        ]),
        { formattedColumns: [0] }
      ),
    "table.rest": (args) => restTable(rest(args)),
    "table.titles.rest": (args) => restTable(rest(args), true),
    "table.with-school": (args, sem) => {
      const list = modules(args, sem)
      if (!list.length) return noneRun
      return markdownTable(
        ["Module", "Title", "AU", "School"],
        list.map((m) => [
          codeLink(m.code),
          m.title,
          formatAu(m.au),
          nameOf(m.faculty)
        ]),
        { formattedColumns: [0] }
      )
    },
    "table.most-indexes": ([limit], sem) => {
      uses.timetables = true
      return markdownTable(
        ["Module", "Indexes"],
        used(
          [...modulesOf(sem).values()]
            .sort((a, b) => indexCount(sem, b.code) - indexCount(sem, a.code))
            .slice(0, Number(limit))
        ).map((m) => [
          `${codeLink(m.code)} ${escapeMarkdown(m.title)}`,
          formatCount(indexCount(sem, m.code))
        ]),
        { formattedColumns: [0] }
      )
    },

    "table.schools": (_, sem) => {
      modules([], sem)
      return markdownTable(
        ["School", "Code", "Modules"],
        schoolsOf(sem).map(({ school, name, count }) => [
          name,
          `[${school}](/mods?moduleFaculty=${school})`,
          formatCount(count)
        ]),
        { formattedColumns: [1] }
      )
    },
    "schools.largest": ([limit], sem) => {
      modules([], sem)
      return listNames(
        schoolsOf(sem)
          .slice(0, Number(limit))
          .map(({ name, count }) => `${name} (${formatCount(count)} modules)`)
      )
    },
    "schools.changed": ([way, from, limit], sem) => {
      modules([], sem)
      return (
        listNames(
          schoolChanges(way, sem, resolveSemester(from, parseSem(sem)))
            .slice(0, Number(limit))
            .map(({ name }) => name)
        ) || null
      )
    },
    "table.schools.changed": ([way, from, limit], sem) => {
      modules([], sem)
      const before = resolveSemester(from, parseSem(sem))
      const changes = schoolChanges(way, sem, before)
      if (!changes.length) return null
      return markdownTable(
        [
          "School",
          fillers.semester([], sem)!,
          fillers.semester([], before)!,
          "Change"
        ],
        changes
          .slice(0, Number(limit))
          .map(({ name, count, was, change: by }) => [
            name,
            formatCount(count),
            formatCount(was),
            `${by > 0 ? "+" : ""}${by}`
          ])
      )
    }
  }
  return { fillers, uses }
}

const codeLinkWithTitle = (m: DbModule | undefined): Fill =>
  m ? `${codeLink(m.code)} (${escapeMarkdown(m.title)})` : null

/**
 * The newest data update that changed something the article shows. None for an
 * article with picks: it is advice, so its date is when someone last edited
 * it.
 */
const lastUpdate = (uses: Uses, sem: SemesterKey) =>
  !uses.picks &&
  getAutomatedDataUpdates().find(
    ({ semesters, items }) =>
      semesters.includes(sem.code) &&
      items.some(({ kind, courses }) =>
        kind === "courses"
          ? courses.some((code) => uses.courses.has(code))
          : kind === "exams"
            ? uses.exams
            : uses.timetables
      )
  )?.date

/** Markdown joins a table to any line above or below it but a heading. */
const standsAlone = (line: string, i: number, lines: string[]) =>
  /^\{\{[^{}]*\}\}$/.test(line) &&
  [lines[i - 1], lines[i + 1]].every((next) => !next || /^#+ /.test(next))

const FRONTMATTER = /^---\n[\s\S]*?\n---\n/

const filled = new Map<string, string>()

/**
 * An article's Markdown with its placeholders filled in and `updated` moved to
 * the newest data update that changed it. An article without a `semester` in
 * its frontmatter comes back as it is.
 */
export function fillArticle(source: string, name = "article"): string {
  const done = filled.get(source)
  if (done !== undefined) return done

  const [frontmatter = ""] = FRONTMATTER.exec(source) ?? []
  const [, , tag] = /^semester: *(["']?)(\w+)\1 *$/m.exec(frontmatter) ?? []
  if (!tag) {
    if (/\{\{|\}\}/.test(source))
      throw new Error(
        `${name}: add "semester" to use {{ }} (src/lib/server/article-data.ts)`
      )
    return source
  }
  const own =
    tag === "current" ? articleSemester(CURRENT_SEMESTER) : parseSem(tag)
  if (!parseSemesterCode(own.sem) || !modulesOf(own.sem).size)
    throw new Error(`${name}: no course data for semester "${tag}"`)

  const body = source.slice(frontmatter.length)
  const { fillers, uses } = createFillers(own, body)

  const fillLines = (lines: string, quote: (value: string) => string) =>
    lines
      .split("\n")
      .flatMap((line, i, all) => {
        // Checked before filling, as a course title may have braces in it.
        if (/\{\{|\}\}/.test(line.replace(PLACEHOLDER, "")))
          throw new Error(`${name}: unfinished {{ }}: ${line}`)
        let leaveOut = false
        const out = line.replace(PLACEHOLDER, (whole, call: string) => {
          const [key, ...rest] = call.split(/\s+/)
          const at = rest.find((arg) => arg.startsWith("@"))
          try {
            if (!Object.hasOwn(fillers, key))
              throw new Error(
                `no such placeholder, only ${Object.keys(fillers).join(", ")}`
              )
            checkCall(
              key,
              rest.filter((arg) => arg !== at),
              at
            )
            if (key.startsWith("table") && !standsAlone(line, i, all))
              throw new Error(
                "a table needs a line of its own, with a blank line on each side"
              )
            const value = fillers[key](
              rest.filter((arg) => arg !== at),
              at ? resolveSemester(at.slice(1), own) : own.sem
            )
            if (value === null) {
              // A page without its title or description breaks the build.
              if (lines === frontmatter)
                throw new Error("has no value, which frontmatter needs")
              leaveOut = true
            }
            if (lines === frontmatter && value?.includes("]("))
              throw new Error("is a link, which frontmatter shows as text")
            return quote(value ?? "")
          } catch (error) {
            throw new Error(`${name}: ${whole}: ${(error as Error).message}`, {
              cause: error
            })
          }
        })
        return leaveOut ? [] : [out]
      })
      .join("\n")

  const filledBody = fillLines(body, (value) => value)
  const result =
    fillLines(frontmatter, (value) => JSON.stringify(value).slice(1, -1))
      // The later of the author's date and the data's.
      .replace(/^updated: *["']?([\d-]+)["']?/m, (line, date: string) => {
        const data = lastUpdate(uses, own)
        return data && data > date ? `updated: "${data}"` : line
      }) + filledBody
  filled.set(source, result)
  return result
}
