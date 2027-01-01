import SEMESTERS from "@/data/api/semesters.json"

import type { SearchDescriptions, SeasonIndexes } from "@/types/data"
import type { AllModule } from "@/types/mods"
import { filterModules } from "@/lib/filter-modules"
import { MCP_BATCH_MAX_BYTES } from "@/lib/mcp/limits"
import { VACANCY_INFO } from "@/lib/vacancy/format"
import type { VacancyFeed } from "@/lib/vacancy/feed"
import { getModuleLabels, isBde } from "@/lib/module-labels"
import { getTopic, matchesTopic } from "@/lib/module-topics"
import { parseClock } from "@/lib/parse-time"
import { ToolError } from "@/lib/webmcp/core"
import { CURRENT_SEMESTER_CODE, semCode, semToCode } from "@/lib/semester-terms"
import { MONTHS, shortDayName } from "@/lib/format"

// Pure helpers shared by the browser WebMCP handlers and the worker's /mcp
// handlers, so both search, filter and describe data the same way.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/ // e.g. "2026-11-03"
const WRITTEN_DATE = /^(\d{1,2}) +([a-z]{3,9}) +(\d{4})$/ // e.g. "3 nov 2026"

export const describeSlot = (slot: Index) => {
  const type = slot.isCustom ? slot.remarks : slot.type
  const remarks = slot.isCustom ? "" : slot.remarks
  return {
    type,
    ...(slot.group.trim().length > 0 ? { group: slot.group } : {}),
    day: shortDayName(slot.day) || "Online/TBA",
    time: slot.day ? slot.time : "no fixed time",
    ...(slot.venue.trim().length > 0 ? { venue: slot.venue } : {}),
    ...(remarks.trim().length > 0 ? { remarks } : {})
  }
}

const MONTH_NAMES = MONTHS.map((month) => month.toLowerCase())

/**
 * "2026-11-23", "23 Nov 2026" or "23 November 2026" -> "23 november 2026", the
 * casing list_exams compares in. Blank means no date filter. Anything else is
 * an error, because it would match no exam and read as "no exams that day".
 */
export function normaliseDate(value: string): string {
  const v = value.trim().toLowerCase()
  if (!v) return ""
  const iso = ISO_DATE.exec(v)
  const written = WRITTEN_DATE.exec(v)
  const year = Number(iso?.[1] ?? written?.[3])
  const day = Number(iso?.[3] ?? written?.[1])
  const month = iso
    ? Number(iso[2]) - 1
    : MONTH_NAMES.findIndex((name) => written && name.startsWith(written[2]))
  const date = new Date(Date.UTC(year, month, day))
  // Rejects dates that do not exist, such as 31 February.
  if (
    month < 0 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== day
  ) {
    throw new ToolError(
      `"${value.trim().slice(0, 40)}" is not a date. Use YYYY-MM-DD or a written date with the year, such as 23 November 2026.`,
      "invalid_input"
    )
  }
  return `${day} ${MONTH_NAMES[month]} ${year}`
}

export interface SearchArgs {
  query: string
  category: string
  school: string
  level: string
  au?: number
  currentOnly: boolean
  limit: number
  /** Only modules NTU does not list in the exam timetable. */
  noExam?: boolean
  noPrerequisites?: boolean
  passFail?: boolean
  /** A MODULE_TOPICS slug. */
  topic?: string
  /** Days a current-semester index may use (1 = Monday ... 7 = Sunday). */
  allowedDays?: number[]
  /** Earliest allowed class start time as HHMM, e.g. 930. */
  timeStart?: number
  /** Latest allowed class end time as HHMM, e.g. 1730. */
  timeEnd?: number
}

const labelFilter = (args: SearchArgs): string | undefined => {
  const ids: string[] = []
  if (args.noExam) ids.push("noExam")
  if (args.noPrerequisites) ids.push("noPrerequisites")
  if (args.passFail) ids.push("passFail")
  return ids.length > 0 ? ids.join(",") : undefined
}

/**
 * Search_modules for the browser and for /mcp. `base` prefixes the module URL:
 * empty in the page, the site origin for agents that are not on it.
 * `descriptions` is the lazy search file (code -> [title, description]);
 * without it only codes and titles are matched, which is what the agent gets
 * for a code-shaped query that never needs the file.
 */
export function searchModuleList(
  modules: AllModule[],
  args: SearchArgs,
  base = "",
  descriptions?: SearchDescriptions,
  indexes?: SeasonIndexes
) {
  const hasScheduleFilter = Boolean(
    args.allowedDays?.length ||
    args.timeStart !== undefined ||
    args.timeEnd !== undefined
  )
  let results = filterModules(modules, {
    searchTerm: args.query.trim(),
    moduleType: args.category,
    moduleFaculty: args.school,
    moduleLevel: args.level,
    moduleLabels: labelFilter(args),
    currentOnly: hasScheduleFilter || args.currentOnly,
    allowedDays: args.allowedDays,
    timeStart: args.timeStart,
    timeEnd: args.timeEnd,
    indexes,
    requireSchedule: hasScheduleFilter,
    descriptions
  })
  if (args.au !== undefined) {
    results = results.filter((m) => m.au === args.au)
  }
  if (args.topic) {
    const topic = getTopic(args.topic)
    // The validator and the input schema reject unknown slugs; ignoring one
    // here would silently return unfiltered results instead of failing.
    if (topic) {
      results = results.filter((m) => {
        if (topic.scope === "bde" && !isBde(m)) return false
        const entry = descriptions?.[m.code]
        return matchesTopic(
          topic,
          m.code,
          m.title || entry?.[0] || "",
          entry?.[1] ?? ""
        )
      })
    }
  }
  return {
    total: results.length,
    shown: Math.min(results.length, args.limit),
    modules: results.slice(0, args.limit).map((m) => ({
      code: m.code,
      title: m.title,
      au: m.au,
      school: m.faculty || null,
      categories: m.categories,
      isBde: isBde(m),
      labels: getModuleLabels(m).map((l) => l.id),
      offeredThisSemester: m.isCurrentSemester,
      lastOffered: semCode(m.latestYear, m.latestSemester),
      url: `${base}/mods/${m.code}`
    }))
  }
}

/** List_semesters result shared by /mcp and WebMCP. */
export const listSemestersResult = () => ({
  current: CURRENT_SEMESTER_CODE,
  semesters: SEMESTERS.map((s) => ({ code: s.code, name: s.name }))
})

/** Structured not-found result for get_module. */
export const moduleNotFound = (code: string) => ({
  code,
  found: false as const,
  note: `No module ${code} exists in the NTU data. Use search_modules to find related codes.`
})

/** Get_module_indexes result shared by /mcp and WebMCP. */
export function moduleIndexesResult(
  code: string,
  semester: string,
  moduleIndexes: Record<string, Index[]> | null | undefined,
  note?: string
) {
  const entries = moduleIndexes ? Object.entries(moduleIndexes) : []
  if (entries.length === 0) {
    return {
      code,
      semester,
      // Listed with no indexes is not the same as not offered.
      offered: Boolean(moduleIndexes),
      indexCount: 0,
      indexes: [],
      note:
        note ??
        (moduleIndexes
          ? `${code} is offered in ${semester}, but no class times are listed.${semester === CURRENT_SEMESTER_CODE ? " get_vacancies shows any index NTU has open now." : ""}`
          : `${code} has no indexes in ${semester}.`)
    }
  }
  const formatted = entries.map(([index, slots]) => ({
    index,
    slots: slots.map(describeSlot)
  }))
  const base = {
    code,
    semester,
    offered: true,
    indexCount: entries.length
  }
  if (entries.length >= 3) {
    const serialised = formatted.map((entry) =>
      entry.slots.map((slot) => JSON.stringify(slot))
    )
    const commonKeys: string[] = []
    const commonSlots: ReturnType<typeof describeSlot>[] = []
    const seen = new Set<string>()
    for (let i = 0; i < formatted[0].slots.length; i++) {
      const key = serialised[0][i]
      if (seen.has(key)) continue
      seen.add(key)
      if (serialised.every((keys) => keys.includes(key))) {
        commonKeys.push(key)
        commonSlots.push(formatted[0].slots[i])
      }
    }
    if (commonKeys.length > 0) {
      const indexes = formatted.map((entry) => {
        const keysLeft = new Set(commonKeys)
        return {
          index: entry.index,
          slots: entry.slots.filter((slot) => {
            const key = JSON.stringify(slot)
            if (!keysLeft.has(key)) return true
            keysLeft.delete(key)
            return false
          })
        }
      })
      return {
        ...base,
        commonSlots,
        indexes,
        note: note ?? "Slots in commonSlots apply to every index listed."
      }
    }
  }
  return { ...base, indexes: formatted }
}

/**
 * Get_vacancies result shared by /mcp and WebMCP, covering both found and
 * unavailable readings. The feed writes the semester as "2026_2"; the tools all
 * use "2026;2".
 */
export function vacancyToolResult(feed: VacancyFeed, code: string) {
  const semester = feed.semester ? semToCode(feed.semester) : null
  const course = feed.semester ? feed.courses[code] : undefined
  if (!feed.semester || !course) {
    return {
      code,
      semester,
      available: false,
      updatedAt: null,
      refresh: VACANCY_INFO,
      indexes: [],
      note: semester
        ? `${code} has no vacancy data for ${semester}.`
        : "No vacancy data is currently available."
    }
  }
  return {
    code,
    semester,
    available: true,
    updatedAt: new Date(course.at).toISOString(),
    refresh: VACANCY_INFO,
    indexes: Object.entries(course.indexes)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([index, [vacancies, waitlist]]) => ({
        index,
        vacancies,
        waitlist
      }))
  }
}

/** A bad code inside a batch result, without failing the other codes. */
export const invalidCodeResult = (code: string, message: string) => ({
  code,
  error: message,
  errorCode: "invalid_code" as const
})

const BATCH_OMITTED_NOTE = `The response reached the ${MCP_BATCH_MAX_BYTES / 1024} KB limit. Codes in omitted were left out; request them with a smaller batch.`

/**
 * Caps a batch response to MCP_BATCH_MAX_BYTES of UTF-8 JSON. Always keeps the
 * first item; remaining codes are listed in `omitted` with a note.
 */
export function capBatchResults<T extends { code: string }>(results: T[]) {
  if (results.length === 0) return { results: [] as T[] }
  const encoder = new TextEncoder()
  const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length
  const response = (kept: T[], omitted: string[]) => ({
    results: kept,
    ...(omitted.length > 0 ? { omitted, note: BATCH_OMITTED_NOTE } : {})
  })
  let kept = [results[0]]
  let omitted = results.slice(1).map((item) => item.code)
  for (let i = 1; i < results.length; i++) {
    const nextKept = [...kept, results[i]]
    const nextOmitted = results.slice(i + 1).map((item) => item.code)
    if (bytes(response(nextKept, nextOmitted)) > MCP_BATCH_MAX_BYTES) break
    kept = nextKept
    omitted = nextOmitted
  }
  return response(kept, omitted)
}

export const VACANCY_UNAVAILABLE_NOTE =
  "Vacancy data is temporarily unavailable; class times are still shown."

/**
 * Adds vacancy info to a get_module_indexes result. Never returns numbers for a
 * semester other than the one the feed was swept for; a failed read keeps the
 * class times with a note.
 */
export function withVacancies<T extends { code: string }>(
  result: T,
  requestedSemester: string,
  feed: VacancyFeed | null
) {
  const sweptSemester = feed?.semester ? semToCode(feed.semester) : null
  if (!feed || sweptSemester !== requestedSemester) {
    return {
      ...result,
      vacancies: null,
      vacanciesNote: feed
        ? sweptSemester
          ? `Vacancy data is only available for the last-swept semester (${sweptSemester}), not ${requestedSemester}.`
          : "Vacancy data is only available for the last-swept semester, and no sweep has run yet."
        : VACANCY_UNAVAILABLE_NOTE
    }
  }
  const {
    code: _code,
    semester: _semester,
    ...vacancies
  } = vacancyToolResult(feed, result.code)
  return { ...result, vacancies }
}

/** Get_exam result shared by /mcp and WebMCP. */
export function examResult(
  code: string,
  semester: string,
  exam: Exam | undefined
) {
  if (!exam) {
    return {
      code,
      semester,
      hasExam: false,
      venue: "not published in this data",
      note: `${code} has no exam listed for ${semester}.`
    }
  }
  return {
    code,
    semester,
    hasExam: true,
    ...exam,
    venue: "not published in this data"
  }
}

/**
 * List_exams: exams whose code or name contains `query`, optionally on one
 * date.
 */
export function filterExams(
  exams: Exam[],
  args: { query: string; date: string; limit: number }
) {
  const query = args.query.trim().toLowerCase()
  const date = normaliseDate(args.date)
  const matches = exams.filter(
    (e) =>
      (!query ||
        e.key.toLowerCase().includes(query) ||
        e.name.toLowerCase().includes(query)) &&
      (!date || e.date.toLowerCase() === date)
  )
  const shown = matches.slice(0, args.limit)
  return { total: matches.length, shown: shown.length, exams: shown }
}

/** Pairs of modules whose exams overlap. */
export function findExamClashes(exams: Record<string, Exam>, codes: string[]) {
  const mine = codes.flatMap((code) => (exams[code] ? [exams[code]] : []))
  const clashes: { between: [string, string]; date: string }[] = []
  for (let i = 0; i < mine.length; i++) {
    for (let j = i + 1; j < mine.length; j++) {
      const a = mine[i]
      const b = mine[j]
      if (a.date !== b.date) continue
      const [aS, aE, bS, bE] = [
        a.start_time,
        a.end_time,
        b.start_time,
        b.end_time
      ].map(parseClock)
      if (aS < bE && bS < aE)
        clashes.push({ between: [a.key, b.key], date: a.date })
    }
  }
  return { exams: mine, clashes }
}
