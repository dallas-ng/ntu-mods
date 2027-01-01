import type { SearchDescriptions, SeasonIndexes } from "@/types/data"
import type { AllModule, ModsGroupBy } from "@/types/mods"
import { getModuleLevel } from "@/lib/module-code"
import { MODULE_LABELS, isBde, shownCategories } from "@/lib/module-labels"
import { MODULE_CATEGORY, MODULE_FACULTY } from "@/lib/module-constants"
import { searchModules, type SearchMatch } from "@/lib/module-search"
import { parseTimeNumber } from "@/lib/parse-time"
import { formatAu } from "@/lib/format"

export const TYPE_PRIORITY: ModuleType[] = [
  "CNY",
  "USP",
  "GERP",
  "MLOAD",
  "GLOAD",
  "CORE"
]

export function getGroupKey(module: AllModule, groupBy: ModsGroupBy): string {
  switch (groupBy) {
    case "level":
      return getModuleLevel(module.code)
    case "au":
      return formatAu(module.au)
    case "faculty":
      return module.faculty || "OTHER"
    case "type": {
      const cats = shownCategories(module)
      if (cats.length === 0) return "OTHER"
      return TYPE_PRIORITY.find((p) => cats.includes(p)) ?? cats[0]
    }
    default:
      return ""
  }
}

export function getGroupLabel(key: string, groupBy: ModsGroupBy): string {
  switch (groupBy) {
    case "level":
      return `Level ${key}`
    case "au":
      return `${key} AU`
    case "faculty":
      return `${MODULE_FACULTY[key as ModuleFaculty] ?? key} (${key})`
    case "type":
      return MODULE_CATEGORY[key as ModuleType] ?? key
    default:
      return key
  }
}

export function groupModules(modules: AllModule[], groupBy: ModsGroupBy) {
  const map = new Map<string, AllModule[]>()
  for (const m of modules) {
    const key = getGroupKey(m, groupBy)
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(m)
  }
  const entries = Array.from(map.entries()).map(([key, mods]) => ({
    key,
    label: getGroupLabel(key, groupBy),
    modules: mods
  }))
  if (groupBy === "level" || groupBy === "au") {
    // Both keys are numbers, so compare them as numbers: a browser where a key
    // was not a string crashed the page on `localeCompare` (#522).
    entries.sort((a, b) => Number(a.key) - Number(b.key))
  } else {
    entries.sort((a, b) => a.label.localeCompare(b.label, "en-US"))
  }
  return entries
}

/**
 * Parses a multi-value filter param ("2,3", or "all"/empty for no filter). A
 * single value like "2" still parses, so older links keep working.
 */
export function parseFilterList(value: string | undefined): string[] {
  if (!value || value === "all") return []
  return value.split(",").filter(Boolean)
}

export interface FilterModulesOptions {
  searchTerm: string
  moduleType: string
  moduleFaculty: string
  moduleLevel: string
  /** Comma list of MODULE_LABELS ids; every one listed must match. */
  moduleLabels?: string
  currentOnly: boolean
  favouritesOnly?: boolean
  favouriteModules?: string[]
  allowedDays?: number[]
  timeStart?: number
  timeEnd?: number
  indexes?: SeasonIndexes
  /** Exclude modules with no schedule data instead of keeping them. */
  requireSchedule?: boolean
  /**
   * Code to [title, description] for the current semester, from the lazy search
   * file. Without it, search covers codes and titles only.
   */
  descriptions?: SearchDescriptions
}

/**
 * Filters modules and reports how each search result matched, so analytics can
 * say whether a query was answered by a title or a description.
 */
export function filterModulesWithMatches(
  modules: AllModule[],
  opts: FilterModulesOptions
): { modules: AllModule[]; matchedBy: Record<string, SearchMatch> } {
  let filtered = modules

  if (opts.currentOnly) {
    filtered = filtered.filter((m) => m.isCurrentSemester)
  }

  if (opts.favouritesOnly && opts.favouriteModules) {
    filtered = filtered.filter((m) => opts.favouriteModules!.includes(m.code))
  }

  const types = parseFilterList(opts.moduleType)
  if (types.length > 0) {
    filtered = filtered.filter((m) =>
      types.some((t) =>
        // GLOAD means BDE, which is isBde's call, not a raw category check.
        t === "GLOAD" ? isBde(m) : m.categories.includes(t as ModuleType)
      )
    )
  }

  const labelIds = parseFilterList(opts.moduleLabels)
  if (labelIds.length > 0) {
    const tests = MODULE_LABELS.filter((l) => labelIds.includes(l.id)).map(
      (l) => l.test
    )
    filtered = filtered.filter((m) => tests.every((test) => test(m)))
  }

  const faculties = parseFilterList(opts.moduleFaculty)
  if (faculties.length > 0) {
    filtered = filtered.filter((m) => faculties.includes(m.faculty))
  }

  const levels = parseFilterList(opts.moduleLevel)
  if (levels.length > 0) {
    filtered = filtered.filter((m) => levels.includes(getModuleLevel(m.code)))
  }

  const hasDayFilter = !!opts.allowedDays && opts.allowedDays.length > 0
  const hasTimeFilter =
    opts.timeStart !== undefined || opts.timeEnd !== undefined
  if ((hasDayFilter || hasTimeFilter) && opts.indexes) {
    filtered = filtered.filter((m) => {
      const mi = opts.indexes![m.code]
      const indexList = mi ? Object.values(mi) : []
      if (indexList.length === 0) return !opts.requireSchedule
      return indexList.some((slots) =>
        slots.every((s) => {
          if (
            hasDayFilter &&
            s.day != null &&
            s.day !== 0 &&
            !opts.allowedDays!.includes(s.day)
          )
            return false
          if (hasTimeFilter && s.time) {
            const { startTime, endTime } = parseTimeNumber(s)
            if (!Number.isNaN(startTime) && !Number.isNaN(endTime)) {
              if (
                (opts.timeStart !== undefined && startTime < opts.timeStart) ||
                (opts.timeEnd !== undefined && endTime > opts.timeEnd)
              )
                return false
            }
          }
          return true
        })
      )
    })
  }

  let matchedBy: Record<string, SearchMatch> = {}
  if (opts.searchTerm) {
    // One ranking for /mods, the MCP and the landing pages: word-start matches
    // over titles, then descriptions when the search file has loaded.
    const search = searchModules(filtered, opts.searchTerm, opts.descriptions)
    filtered = search.results
    matchedBy = search.matchedBy
  }

  return { modules: filtered, matchedBy }
}

export function filterModules(
  modules: AllModule[],
  opts: FilterModulesOptions
): AllModule[] {
  return filterModulesWithMatches(modules, opts).modules
}
