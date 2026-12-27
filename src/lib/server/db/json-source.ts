/**
 * In-memory reader over src/data/api, the canonical course data. Used by
 * db/repo.ts and the build scripts, so there is exactly one place that walks
 * the JSON tree.
 *
 * Each semester file is read and parsed once, then cached for the life of the
 * process — a full build touches every semester anyway (getStaticPaths alone
 * spans all of them), so this is a straight win over re-parsing.
 */

import fs from "fs"
import path from "path"

import { courseFields } from "@/lib/course-fields"
import { deriveCategories, deriveFaculty } from "@/lib/course-rules"
import {
  getModulePrefix,
  groupByPrefix,
  MODULE_CODE_RE,
  relatedModules
} from "@/lib/module-code"
import {
  type SemesterKey,
  CURRENT_SEM,
  currentFirst,
  parseSem,
  semKey,
  semesterSortKey
} from "@/lib/semester-terms"
import type {
  CourseRecord,
  DbExam,
  DbModule,
  DbPrerequisiteNode
} from "@/lib/server/db/types"
import type { CourseFile } from "@/types/data"

const SRC = path.join(process.cwd(), "src/data/api")

// Their formats are in pipelines/formats.json.
type MetadataFile = Record<string, CourseRecord>
type IndexesFile = Record<string, Record<string, Index[]>>
type ExamsFile = Record<string, DbExam>

const readJson = <T>(p: string, fallback: T): T =>
  fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf-8")) as T) : fallback

const metadataCache = new Map<string, MetadataFile>()
function readMetadata(sem: string): MetadataFile {
  let data = metadataCache.get(sem)
  if (!data) {
    data = readJson(path.join(SRC, "metadata", `${sem}.json`), {})
    metadataCache.set(sem, data)
  }
  return data
}

const indexesCache = new Map<string, IndexesFile>()
/**
 * Index keys are sorted per module on the way in — the raw file's nested order
 * follows scrape order, not index-key order, but every consumer (this artifact,
 * the per-module page's index table) expects "08501" before "08504".
 */
export function readIndexes(sem: string): IndexesFile {
  let data = indexesCache.get(sem)
  if (!data) {
    const raw = readJson<IndexesFile>(
      path.join(SRC, "indexes", `${sem}.json`),
      {}
    )
    data = Object.fromEntries(
      Object.entries(raw).map(([code, byKey]) => [
        code,
        Object.fromEntries(
          Object.keys(byKey)
            .sort()
            .map((key) => [key, byKey[key]])
        )
      ])
    )
    indexesCache.set(sem, data)
  }
  return data
}

const examsCache = new Map<string, ExamsFile>()
export function readExams(sem: string): ExamsFile {
  let data = examsCache.get(sem)
  if (!data) {
    data = readJson(path.join(SRC, "exams", `${sem}.json`), {})
    examsCache.set(sem, data)
  }
  return data
}

const examsCoverCache = new Map<string, boolean>()
/**
 * Whether a semester's exam timetable is for its courses, so that a course
 * missing from it has no exam. False for 2025 Semester 2, where only the
 * postgraduate timetable was saved.
 */
export function examsCoverCourses(sem: string): boolean {
  let covers = examsCoverCache.get(sem)
  if (covers === undefined) {
    const codes = Object.keys(readExams(sem))
    const courses = readMetadata(sem)
    covers =
      codes.length > 0 &&
      codes.filter((code) => code in courses).length >= codes.length / 2
    examsCoverCache.set(sem, covers)
  }
  return covers
}

let allSemsCache: string[] | null = null
function listAllSems(): string[] {
  allSemsCache ??= fs
    .readdirSync(path.join(SRC, "metadata"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))
  return allSemsCache
}

let semestersWithOfferingsCache: SemesterKey[] | null = null
/**
 * Every semester that has at least one offering: the current one first, then
 * newest first.
 */
export function semestersWithOfferings(): SemesterKey[] {
  semestersWithOfferingsCache ??= listAllSems()
    .filter((sem) => Object.keys(readMetadata(sem)).length > 0)
    .map(parseSem)
    .sort(currentFirst)
  return semestersWithOfferingsCache
}

let semestersWithExamsCache: SemesterKey[] | null = null
/** Every semester that has at least one exam, in the same order. */
export function semestersWithExams(): SemesterKey[] {
  semestersWithExamsCache ??= listAllSems()
    .filter((sem) => Object.keys(readExams(sem)).length > 0)
    .map(parseSem)
    .sort(currentFirst)
  return semestersWithExamsCache
}

let moduleSemestersCache: Map<string, SemesterKey[]> | null = null
/**
 * Every code's list of offered semesters, in semestersWithOfferings() order.
 * `list[0]` is that module's latest offering everywhere below (the current one
 * when it runs now, else its newest).
 */
function moduleSemestersIndex(): Map<string, SemesterKey[]> {
  if (moduleSemestersCache) return moduleSemestersCache
  const index = new Map<string, SemesterKey[]>()
  for (const s of semestersWithOfferings()) {
    for (const code of Object.keys(readMetadata(s.sem))) {
      let list = index.get(code)
      if (!list) index.set(code, (list = []))
      list.push(s)
    }
  }
  moduleSemestersCache = index
  return index
}

export function getModuleSemesters(code: string): SemesterKey[] {
  return moduleSemestersIndex().get(code) ?? []
}

/**
 * Codes offered in the current semester (~1,100 of the ~4,400 ever offered).
 * The e2e suite uses it to tell the modules that run now from the rest.
 */
export function activeOfferingCodes(): string[] {
  return Object.keys(readMetadata(CURRENT_SEM)).sort()
}

export interface LatestOffering {
  code: string
  sem: string
  year: string
  semester: string
  raw: CourseRecord
}

let latestOfferingsCache: LatestOffering[] | null = null
/** Each module's raw record as of its latest offering, sorted by code. */
export function latestOfferings(): LatestOffering[] {
  if (latestOfferingsCache) return latestOfferingsCache
  const result: LatestOffering[] = []
  for (const [code, sems] of moduleSemestersIndex()) {
    const latest = sems[0]
    const raw = readMetadata(latest.sem)[code]
    if (raw)
      result.push({
        code,
        sem: latest.sem,
        year: latest.year,
        semester: latest.semester,
        raw
      })
  }
  result.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
  latestOfferingsCache = result
  return latestOfferingsCache
}

/**
 * Every offering of every module, sorted by semester newest first then code —
 * the pages scripts/build-offering-pages.mjs writes.
 */
export function allOfferings() {
  const offerings = [...moduleSemestersIndex()].flatMap(([code, semesters]) =>
    semesters.map(({ year, semester, sortKey }) => ({
      code,
      year,
      semester,
      sortKey
    }))
  )
  offerings.sort(
    (a, b) =>
      b.sortKey - a.sortKey || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  )
  return offerings.map(({ code, year, semester }) => ({ code, year, semester }))
}

/**
 * Every offering from `yearCutoff` onwards, excluding each module's latest
 * offering.
 */
export function versionedOfferings(
  yearCutoff: number
): Array<{ code: string; year: string; semester: string }> {
  const result: Array<{ code: string; year: string; semester: string }> = []
  for (const [code, sems] of moduleSemestersIndex()) {
    for (let i = 1; i < sems.length; i++) {
      const s = sems[i]
      if (Number(s.year) >= yearCutoff)
        result.push({ code, year: s.year, semester: s.semester })
    }
  }
  result.sort((a, b) => {
    if (a.code !== b.code) return a.code < b.code ? -1 : 1
    return (
      semesterSortKey(b.year, b.semester) - semesterSortKey(a.year, a.semester)
    )
  })
  return result
}

function shapeModule(raw: CourseRecord): DbModule {
  const searchKeys = [...new Set(raw.searchKeys ?? [])]
  const module: DbModule = {
    searchKeys,
    code: raw.code,
    title: raw.title,
    au: raw.au,
    faculty: deriveFaculty(searchKeys),
    categories: deriveCategories(searchKeys),
    ...courseFields(raw)
  }
  if (raw.prerequisite !== undefined) module.prerequisite = raw.prerequisite
  return module
}

export function getModuleMetadata(
  code: string,
  year: string,
  semester: string
): DbModule | null {
  return getAllModuleMetadata(year, semester)[code] ?? null
}

// Memoised: every prerendered /mods/[module] page asks for the whole
// semester, and re-deriving faculty/categories for ~4k modules per page was
// ~a third of build time. Single-module lookups reuse these same shaped objects
// instead of calling shapeModule again. Callers treat the result as read-only.
const allModuleMetadataCache = new Map<string, Record<string, DbModule>>()
export function getAllModuleMetadata(
  year: string,
  semester: string
): Record<string, DbModule> {
  const sem = semKey(year, semester)
  let shaped = allModuleMetadataCache.get(sem)
  if (!shaped) {
    shaped = Object.fromEntries(
      Object.entries(readMetadata(sem)).map(([code, raw]) => [
        code,
        shapeModule(raw)
      ])
    )
    allModuleMetadataCache.set(sem, shaped)
  }
  return shaped
}

export function getModuleIndexesData(
  code: string,
  year: string,
  semester: string
): Record<string, Index[]> {
  return readIndexes(semKey(year, semester))[code] ?? {}
}

export function getModuleExamData(
  code: string,
  year: string,
  semester: string
): DbExam | null {
  return readExams(semKey(year, semester))[code] ?? null
}

export function getSemesterExamsData(
  year: string,
  semester: string
): Record<string, DbExam> {
  return readExams(semKey(year, semester))
}

let prerequisiteGraphCache: Record<string, DbPrerequisiteNode> | null = null
/**
 * Each module's prerequisites as of its latest offering, plus the inverse
 * edges. Only prerequisite items that are module codes become edges, the rest
 * are free text. Modules with no edges in either direction are omitted.
 */
function prerequisiteGraph(): Record<string, DbPrerequisiteNode> {
  if (prerequisiteGraphCache) return prerequisiteGraphCache
  const requiredBy = new Map<string, Set<string>>()
  const requires = new Map<string, Set<string>>()
  for (const { code, raw } of latestOfferings()) {
    const codes = new Set(
      (raw.prerequisite ?? [])
        .flat()
        .filter((item) => MODULE_CODE_RE.test(item))
    )
    requires.set(code, codes)
    for (const required of codes) {
      if (!requiredBy.has(required)) requiredBy.set(required, new Set())
      requiredBy.get(required)!.add(code)
    }
  }

  const graph: Record<string, DbPrerequisiteNode> = {}
  for (const { code, raw } of latestOfferings()) {
    const from = [...requires.get(code)!].sort()
    const by = [...(requiredBy.get(code) ?? [])].sort()
    if (from.length > 0 || by.length > 0)
      graph[code] = { title: raw.title, requires: from, requiredBy: by }
  }
  prerequisiteGraphCache = graph
  return graph
}

const prefixGroupsCache = new Map<string, Map<string, DbModule[]>>()
/** A semester's modules by the letters of their code, once per semester. */
function prefixGroups({ year, semester, sem }: SemesterKey) {
  let groups = prefixGroupsCache.get(sem)
  if (!groups) {
    groups = groupByPrefix(Object.values(getAllModuleMetadata(year, semester)))
    prefixGroupsCache.set(sem, groups)
  }
  return groups
}

/**
 * All we have on one module: `courses/{code}.json` for the Worker, and what the
 * build itself renders its pages from. course-file.ts reads it.
 */
export function getCourse(code: string): CourseFile | null {
  const semesters = getModuleSemesters(code)
  if (!semesters.length) return null
  const graph = prerequisiteGraph()
  const { requires = [], requiredBy = [] } = graph[code] ?? {}
  const linked = [...new Set([...requires, ...requiredBy])].sort()
  return {
    offerings: semesters.map(({ year, semester, sem }) => {
      const {
        faculty = "",
        categories = [],
        ...course
      } = getAllModuleMetadata(year, semester)[code]
      const exam = readExams(sem)[code]
      return {
        year,
        semester,
        course,
        faculty,
        categories,
        indexes: readIndexes(sem)[code] ?? {},
        ...(exam && { exam })
      }
    }),
    requires,
    requiredBy,
    titles: Object.fromEntries(
      linked.flatMap((c) => (graph[c] ? [[c, graph[c].title]] : []))
    ),
    related: relatedModules(
      prefixGroups(semesters[0]).get(getModulePrefix(code)) ?? [],
      code
    ).map(({ code, title }) => ({ code, title }))
  }
}
