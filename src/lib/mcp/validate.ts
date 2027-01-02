// Input checks and normalisation for the /mcp tools. The MCP SDK validates
// against definitions.ts first; these also guard direct callers and normalise
// accepted values (such as trimming codes and mapping BDE -> GLOAD).

import SEMESTERS from "@/data/api/semesters.json"

import {
  MAX_PROGRAMME_ID_LENGTH,
  MAX_QUERY_LENGTH,
  MCP_BATCH_MAX_CODES,
  MCP_PROGRAMME_AU_DEFAULT_LIMIT,
  MCP_PROGRAMME_AU_MAX_LIMIT
} from "@/lib/mcp/limits"
import {
  MODULE_CODE_INPUT,
  MODULE_LEVELS,
  type ModuleLevel
} from "@/lib/module-code"
import { MODULE_TOPICS, getTopic } from "@/lib/module-topics"
import {
  PROGRAMME_CATEGORIES,
  type ProgrammeCategory
} from "@/lib/programme-au-categories"
import { currentSemester, currentYear } from "@/lib/semesters"
import { ToolError } from "@/lib/webmcp/core"
import { semCode } from "@/lib/semester-terms"
import { MODULE_TYPES } from "@/lib/module-constants"

export { MAX_QUERY_LENGTH }

export type Args = Record<string, unknown>

const SCHOOL = /^[A-Z0-9]{2,8}$/ // e.g. "CSC"
const KNOWN_SEMESTERS = new Set(SEMESTERS.map((s) => s.code))

const MAX_ECHO = 64
const preview = (raw: unknown, max = MAX_ECHO) => {
  const text = String(raw)
  return text.length > max ? `${text.slice(0, max)}…` : text
}

const normaliseModuleCode = (raw: unknown) =>
  String(raw ?? "")
    .trim()
    .toUpperCase()

export function moduleCode(args: Args): string {
  const value = normaliseModuleCode(args.code)
  if (!MODULE_CODE_INPUT.test(value)) {
    throw new ToolError(
      `"${preview(args.code)}" is not a valid module code.`,
      "invalid_code"
    )
  }
  return value
}

export type ModuleCodeEntry =
  { raw: string; code: string } | { raw: string; error: string }

/**
 * One code with `code`, or a batch with `codes` (never both). A batch entry
 * that is not a module code becomes an error entry, so one bad code cannot fail
 * the rest of the batch; valid duplicates collapse case-insensitively in
 * first-seen order.
 */
export function moduleCodes(
  args: Args,
  maxCodes = MCP_BATCH_MAX_CODES
):
  | { mode: "single"; code: string }
  | { mode: "batch"; entries: ModuleCodeEntry[] } {
  const hasCode = args.code !== undefined
  const hasCodes = args.codes !== undefined
  if (!hasCode && !hasCodes) {
    throw new ToolError(
      "Pass code (one module) or codes (a list).",
      "invalid_input"
    )
  }
  if (hasCode && hasCodes) {
    throw new ToolError("Pass either code or codes, not both.", "invalid_input")
  }
  if (hasCode) return { mode: "single", code: moduleCode(args) }
  if (
    !Array.isArray(args.codes) ||
    args.codes.length < 1 ||
    args.codes.length > maxCodes
  ) {
    throw new ToolError(
      `codes must be an array of 1 to ${maxCodes} module codes.`,
      "invalid_input"
    )
  }
  const seen = new Set<string>()
  const entries: ModuleCodeEntry[] = []
  for (const entry of args.codes) {
    const value = typeof entry === "string" ? normaliseModuleCode(entry) : ""
    if (!MODULE_CODE_INPUT.test(value)) {
      entries.push({
        raw: preview(entry),
        error: `"${preview(entry)}" is not a valid module code.`
      })
      continue
    }
    if (seen.has(value)) continue
    seen.add(value)
    entries.push({
      raw: typeof entry === "string" ? entry : preview(entry),
      code: value
    })
  }
  return { mode: "batch", entries }
}

/**
 * A semester that has data. Both year and semester, or neither for the current
 * one.
 */
export function semesterOf(args: Args) {
  const hasYear = args.year !== undefined
  const hasSemester = args.semester !== undefined
  if (hasYear !== hasSemester) {
    throw new ToolError(
      "Pass both year and semester, or neither for the current semester.",
      "invalid_semester"
    )
  }
  const year = String(args.year ?? currentYear).trim()
  const semester = String(args.semester ?? currentSemester)
    .trim()
    .toUpperCase()
  if (!KNOWN_SEMESTERS.has(semCode(year, semester))) {
    throw new ToolError(
      `No data for ${preview(semCode(year, semester))}. Use list_semesters for the semesters that have data.`,
      "unknown_semester"
    )
  }
  return { year, semester }
}

export function queryOf(value: unknown): string {
  const query = String(value ?? "").trim()
  if (query.length > MAX_QUERY_LENGTH) {
    throw new ToolError(`query must be at most ${MAX_QUERY_LENGTH} characters.`)
  }
  return query
}

export function limitOf(value: unknown, fallback: number, max: number) {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback
}

/** A boolean search flag, or undefined when the caller left it out. */
export function flagOf(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "boolean") {
    throw new ToolError(`${name} must be true or false.`)
  }
  return value
}

/** A MODULE_TOPICS slug, or undefined when the caller left it out. */
export function topicOf(value: unknown): string | undefined {
  if (value === undefined) return undefined
  const slug = String(value).trim().toLowerCase()
  if (!getTopic(slug)) {
    throw new ToolError(
      `topic must be one of ${MODULE_TOPICS.map((t) => t.slug).join(", ")}.`
    )
  }
  return slug
}

const MAX_COHORT_LENGTH = 20

/** Inputs of get_programme_au, and the query parameters of /api/programme-au. */
export const PROGRAMME_AU_PARAMS = [
  "query",
  "id",
  "category",
  "cohort",
  "noPhysics",
  "includeYears",
  "limit"
] as const

/**
 * Input check shared by get_programme_au and GET /api/programme-au, which only
 * differ in how many programmes they return.
 */
export function programmeAuArgs(
  args: Args,
  limits = {
    default: MCP_PROGRAMME_AU_DEFAULT_LIMIT,
    max: MCP_PROGRAMME_AU_MAX_LIMIT
  }
) {
  let id: string | undefined
  if (args.id !== undefined) {
    id = String(args.id).trim()
    if (!id || id.length > MAX_PROGRAMME_ID_LENGTH) {
      throw new ToolError(
        `id must be 1 to ${MAX_PROGRAMME_ID_LENGTH} characters.`
      )
    }
  }

  let cohort: string | undefined
  if (args.cohort !== undefined) {
    cohort = String(args.cohort).trim()
    if (!cohort || cohort.length > MAX_COHORT_LENGTH) {
      throw new ToolError(
        `cohort must be 1 to ${MAX_COHORT_LENGTH} characters, such as 2026-2027.`
      )
    }
  }

  const category = String(args.category ?? "all")
    .trim()
    .toLowerCase()
  if (
    category !== "all" &&
    !(PROGRAMME_CATEGORIES as readonly string[]).includes(category)
  ) {
    throw new ToolError(
      `category must be one of ${PROGRAMME_CATEGORIES.join(", ")} or all.`
    )
  }

  return {
    query: queryOf(args.query),
    id,
    category: category as ProgrammeCategory | "all",
    cohort,
    noPhysics: flagOf(args.noPhysics, "noPhysics") ?? false,
    includeYears: flagOf(args.includeYears, "includeYears"),
    limit: limitOf(args.limit, limits.default, limits.max)
  }
}

const HHMM_TEXT = /^([01]\d|2[0-3])[0-5]\d$/

function searchDayList(value: unknown): number[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length < 1 || value.length > 7) {
    throw new ToolError(
      "allowedDays must be an array of 1 to 7 days (1 = Monday ... 7 = Sunday).",
      "invalid_input"
    )
  }
  const days = new Set<number>()
  for (const day of value) {
    if (!Number.isInteger(day) || (day as number) < 1 || (day as number) > 7) {
      throw new ToolError(
        "allowedDays must contain integers from 1 to 7 (1 = Monday ... 7 = Sunday).",
        "invalid_input"
      )
    }
    days.add(day as number)
  }
  return [...days]
}

function searchTime(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined
  const text = typeof value === "string" ? value.trim() : ""
  if (!HHMM_TEXT.test(text)) {
    throw new ToolError(
      `${name} must be a 24-hour HHMM time such as 0930.`,
      "invalid_input"
    )
  }
  return Number(text)
}

/** Filters for search_modules. "all" means no filter. */
export function searchFilters(args: Args) {
  let category = String(args.category ?? "all")
    .trim()
    .toUpperCase()
  if (category === "ALL") category = "all"
  if (category === "BDE") category = "GLOAD"
  if (category !== "all" && !MODULE_TYPES.includes(category as ModuleType)) {
    throw new ToolError(`category must be one of ${MODULE_TYPES.join(", ")}.`)
  }
  let level = String(args.level ?? "all").trim()
  if (level.toUpperCase() === "ALL") level = "all"
  if (level !== "all" && !MODULE_LEVELS.includes(level as ModuleLevel)) {
    throw new ToolError("level must be a digit from 0 to 9.")
  }
  const code = String(args.school ?? "")
    .trim()
    .toUpperCase()
  if (code && !SCHOOL.test(code)) {
    throw new ToolError("school must be a school code such as CSC or EEE.")
  }
  const school = code && code !== "ALL" ? code : "all"
  let au: number | undefined
  if (args.au !== undefined) {
    au = Number(args.au)
    if (!Number.isFinite(au)) throw new ToolError("au must be a number.")
  }
  const allowedDays = searchDayList(args.allowedDays)
  const timeStart = searchTime(args.timeStart, "timeStart")
  const timeEnd = searchTime(args.timeEnd, "timeEnd")
  if (
    timeStart !== undefined &&
    timeEnd !== undefined &&
    timeEnd <= timeStart
  ) {
    throw new ToolError(
      "timeEnd must be later than timeStart.",
      "invalid_input"
    )
  }
  return {
    category,
    level,
    school,
    au,
    noExam: flagOf(args.noExam, "noExam"),
    noPrerequisites: flagOf(args.noPrerequisites, "noPrerequisites"),
    passFail: flagOf(args.passFail, "passFail"),
    topic: topicOf(args.topic),
    allowedDays,
    timeStart,
    timeEnd
  }
}
