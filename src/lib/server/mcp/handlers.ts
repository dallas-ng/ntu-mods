// The code behind each /mcp tool. All I/O comes in through `deps`, so the
// handlers run (and are tested) without a worker. Memoised files live in the
// closure: create the handlers once per isolate, not once per request.

import { siteConfig } from "@/config/site"
import {
  MCP_EXAMS_DEFAULT_LIMIT,
  MCP_EXAMS_MAX_LIMIT,
  MCP_SEARCH_DEFAULT_LIMIT,
  MCP_SEARCH_MAX_LIMIT
} from "@/lib/mcp/limits"
import type {
  CourseFile,
  CourseLatestFile,
  ModulesFile,
  SearchFile,
  SeasonExams,
  SeasonIndexes
} from "@/types/data"
import {
  capBatchResults,
  examResult,
  filterExams,
  invalidCodeResult,
  listSemestersResult,
  moduleIndexesResult,
  moduleNotFound,
  searchModuleList,
  vacancyToolResult,
  withVacancies
} from "@/lib/mcp/shared"
import {
  academicCalendarResult,
  cgpaTargetsResult,
  fgoRulesResult,
  planTimetableResult,
  projectCgpaResult
} from "@/lib/mcp/student-tools"
import {
  flagOf,
  limitOf,
  moduleCode,
  moduleCodes,
  queryOf,
  searchFilters,
  semesterOf,
  type Args
} from "@/lib/mcp/validate"
import {
  latestOfferingFromSlim,
  moduleOffering,
  offeringFromLatest,
  slimCourse
} from "@/lib/course-file"
import { toModuleJson } from "@/lib/module-json"
import { CODE_QUERY_RE } from "@/lib/module-search"
import { currentSemester, currentYear } from "@/lib/semesters"
import { mergeVacancyFeeds, type VacancyFeed } from "@/lib/vacancy/feed"
import { ToolError } from "@/lib/webmcp/core"
import { optimiseFgo } from "@/lib/webmcp/optimise-fgo"
import {
  CURRENT_SEM,
  isCurrentSemester,
  semCode,
  semKey
} from "@/lib/semester-terms"

export interface McpDeps {
  /** Parsed JSON of a static file under /data/api, or null if it does not exist. */
  loadAsset(path: string): Promise<unknown | null>
  /** Everything about one course, or null for a code that does not exist. */
  readCourse(code: string): Promise<CourseFile | null>
  /** One course's latest offering only, or null for a code that does not exist. */
  readLatestCourse?(code: string): Promise<CourseLatestFile | null>
  /** The newest vacancy reading for every course, from D1. */
  readVacancies(code: string): Promise<VacancyFeed>
  /** The newest vacancy readings for several courses, in one D1 query. */
  readVacanciesBatch?(codes: string[]): Promise<VacancyFeed>
}

const SITE = siteConfig.url
const UNAVAILABLE = "The module service is unavailable. Try again shortly."

export function createMcpHandlers(deps: McpDeps) {
  // One promise per file. A failed load is dropped so the next call retries.
  // Required assets also drop a resolved null instead of sticking at null.
  // Only files that answer many calls are kept. A course's own file is small and
  // read again each time.
  const files = new Map<string, Promise<unknown>>()
  const memo = <T>(path: string, cacheNull = true): Promise<T> => {
    let hit = files.get(path)
    if (!hit) {
      hit = deps
        .loadAsset(path)
        .then((value) => {
          if (value === null && !cacheNull) files.delete(path)
          return value
        })
        .catch((e) => {
          files.delete(path)
          throw e
        })
      files.set(path, hit)
    }
    return hit as Promise<T>
  }

  const loadModules = async () => {
    const data = await memo<ModulesFile | null>("/data/api/modules.json", false)
    if (!data)
      throw new ToolError(
        "The module list is unavailable.",
        "upstream_unavailable"
      )
    return data.modules
  }

  const loadExams = async (year: string, semester: string) =>
    (await memo<SeasonExams | null>(
      `/data/api/exams/${semKey(year, semester)}.json`
    )) ?? {}

  const loadCurrentIndexes = async () => {
    const data = await memo<SeasonIndexes | null>(
      `/data/api/indexes/${CURRENT_SEM}.json`,
      false
    )
    if (!data)
      throw new ToolError(
        "The class index list is unavailable.",
        "upstream_unavailable"
      )
    return data
  }

  // About 0.75 MB of descriptions. Loaded on the first call whose query is not
  // code-shaped or that filters by topic, never for a code query. Optional:
  // failure degrades to code + title search instead of failing the tool call.
  const loadDescriptions = async () => {
    try {
      return (
        await memo<SearchFile | null>(`/data/api/search/${CURRENT_SEM}.json`)
      )?.modules
    } catch (error) {
      console.error("[mcp] search descriptions unavailable", error)
      return undefined
    }
  }

  const retryOnce = async <T>(fn: () => Promise<T>, label: string) => {
    try {
      return await fn()
    } catch {
      try {
        return await fn()
      } catch (error) {
        console.error(`[mcp] ${label} failed`, error)
        throw new ToolError(UNAVAILABLE, "upstream_unavailable")
      }
    }
  }

  const readCourse = (code: string) =>
    retryOnce(() => deps.readCourse(code), "course read")

  const readLatest = (code: string) =>
    deps.readLatestCourse
      ? retryOnce(() => deps.readLatestCourse!(code), "course read")
      : readCourse(code).then((file) => (file ? slimCourse(file) : null))

  const readVacancies = (code: string) =>
    retryOnce(() => deps.readVacancies(code), "vacancy read")

  const readVacanciesMany = (codes: string[]) =>
    deps.readVacanciesBatch
      ? retryOnce(() => deps.readVacanciesBatch!(codes), "vacancy read")
      : Promise.all(codes.map((code) => readVacancies(code))).then(
          mergeVacancyFeeds
        )

  const tryReadVacanciesMany = async (codes: string[]) => {
    try {
      return await readVacanciesMany(codes)
    } catch {
      return null
    }
  }

  return {
    list_semesters: listSemestersResult,

    search_modules: async (args: Args) => {
      const {
        category,
        level,
        school,
        au,
        noExam,
        noPrerequisites,
        passFail,
        topic,
        allowedDays,
        timeStart,
        timeEnd
      } = searchFilters(args)
      const query = queryOf(args.query)
      const wantsDescriptions =
        topic !== undefined || (query !== "" && !CODE_QUERY_RE.test(query))
      const wantsSchedule =
        Boolean(allowedDays?.length) ||
        timeStart !== undefined ||
        timeEnd !== undefined
      const [modules, descriptions, indexes] = await Promise.all([
        loadModules(),
        wantsDescriptions ? loadDescriptions() : Promise.resolve(undefined),
        wantsSchedule ? loadCurrentIndexes() : Promise.resolve(undefined)
      ])
      return searchModuleList(
        modules,
        {
          query,
          category,
          school,
          level,
          au,
          noExam,
          noPrerequisites,
          passFail,
          topic,
          allowedDays,
          timeStart,
          timeEnd,
          currentOnly: args.currentSemesterOnly !== false,
          limit: limitOf(
            args.limit,
            MCP_SEARCH_DEFAULT_LIMIT,
            MCP_SEARCH_MAX_LIMIT
          )
        },
        SITE,
        descriptions,
        indexes
      )
    },

    get_module: async (args: Args) => {
      const code = moduleCode(args)
      const course = await readLatest(code)
      return course
        ? toModuleJson(latestOfferingFromSlim(course))
        : moduleNotFound(code)
    },

    get_module_indexes: async (args: Args) => {
      const selected = moduleCodes(args)
      const { year, semester } = semesterOf(args)
      const semesterLabel = semCode(year, semester)
      const includeVacancies =
        flagOf(args.includeVacancies, "includeVacancies") === true
      const isCurrent = isCurrentSemester(year, semester)

      const indexesFor = async (code: string) => {
        if (isCurrent) {
          const latest = await readLatest(code)
          return moduleIndexesResult(
            code,
            semesterLabel,
            latest && offeringFromLatest(latest, year, semester)?.indexes,
            latest ? undefined : moduleNotFound(code).note
          )
        }
        const course = await readCourse(code)
        return moduleIndexesResult(
          code,
          semesterLabel,
          course && moduleOffering(course, year, semester)?.indexes,
          course ? undefined : moduleNotFound(code).note
        )
      }

      if (selected.mode === "single") {
        const result = await indexesFor(selected.code)
        if (!includeVacancies) return result
        const feed = await tryReadVacanciesMany([selected.code])
        return withVacancies(result, semesterLabel, feed)
      }

      const validCodes = selected.entries.flatMap((entry) =>
        "code" in entry ? [entry.code] : []
      )
      const [results, feed] = await Promise.all([
        Promise.all(
          selected.entries.map(async (entry) =>
            "code" in entry
              ? await indexesFor(entry.code)
              : invalidCodeResult(entry.raw, entry.error)
          )
        ),
        includeVacancies && validCodes.length > 0
          ? tryReadVacanciesMany(validCodes)
          : Promise.resolve(null)
      ])
      const withCounts = includeVacancies
        ? results.map((result) =>
            "errorCode" in result
              ? result
              : withVacancies(result, semesterLabel, feed)
          )
        : results
      return capBatchResults(withCounts)
    },

    get_vacancies: async (args: Args) => {
      const selected = moduleCodes(args)
      if (selected.mode === "single") {
        const code = selected.code
        return vacancyToolResult(await readVacancies(code), code)
      }
      const validCodes = selected.entries.flatMap((entry) =>
        "code" in entry ? [entry.code] : []
      )
      const feed =
        validCodes.length > 0 ? await readVacanciesMany(validCodes) : undefined
      const results = selected.entries.map((entry) =>
        "code" in entry
          ? vacancyToolResult(feed!, entry.code)
          : invalidCodeResult(entry.raw, entry.error)
      )
      return capBatchResults(results)
    },

    get_exam: async (args: Args) => {
      const selected = moduleCodes(args)
      const { year, semester } = semesterOf(args)
      const semesterLabel = semCode(year, semester)
      if (selected.mode === "single") {
        const exam = (await loadExams(year, semester))[selected.code]
        return examResult(selected.code, semesterLabel, exam)
      }
      const hasValid = selected.entries.some((entry) => "code" in entry)
      const exams = hasValid ? await loadExams(year, semester) : {}
      const results = selected.entries.map((entry) =>
        "code" in entry
          ? examResult(entry.code, semesterLabel, exams[entry.code])
          : invalidCodeResult(entry.raw, entry.error)
      )
      return capBatchResults(results)
    },

    list_exams: async (args: Args) => {
      const { year, semester } = semesterOf(args)
      return {
        semester: semCode(year, semester),
        ...filterExams(Object.values(await loadExams(year, semester)), {
          query: queryOf(args.query),
          date: String(args.date ?? ""),
          limit: limitOf(
            args.limit,
            MCP_EXAMS_DEFAULT_LIMIT,
            MCP_EXAMS_MAX_LIMIT
          )
        })
      }
    },

    get_programme_au: async (args: Args) =>
      (await import("@/lib/mcp/programme-au-tools")).programmeAuToolResult(
        args
      ),
    check_degree_progress: async (args: Args) =>
      (await import("@/lib/mcp/programme-au-tools")).degreeProgressResult(args),

    plan_timetable: (args: Args) =>
      planTimetableResult(args, {
        loadIndexes: async (code) => {
          const latest = await readLatest(code)
          return (
            latest &&
            offeringFromLatest(latest, currentYear, currentSemester)?.indexes
          )
        },
        loadExams: () => loadExams(currentYear, currentSemester)
      }),

    get_academic_calendar: () => academicCalendarResult(),
    calculate_cgpa_targets: cgpaTargetsResult,
    project_cgpa: projectCgpaResult,
    get_fgo_rules: fgoRulesResult,
    optimise_fgo: optimiseFgo
  }
}

export type McpHandlers = ReturnType<typeof createMcpHandlers>
