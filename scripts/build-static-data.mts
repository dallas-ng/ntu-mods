/**
 * Prebuild: generate the static data files the client fetches, directly from
 * src/data/api rather than from a compiled SQLite copy of it.
 *
 * Requests to static assets are free and unmetered on Workers, and the
 * timetable generator genuinely needs a whole semester's index set in the
 * browser at once — so these stay bulk static artifacts.
 *
 * Emitted. The browser reads its files through src/lib/data-files.ts, and
 * src/types/data.ts has their types:
 *   public/data/api/indexes/{sem}.json
 *   public/data/api/exams/{sem}.json
 *   public/data/api/modules.json
 *   public/data/api/search/{sem}.json    lazy non-code module search
 *   public/data/api/random-samples.json  the settings preview
 *   public/data/api/status.json          the menus
 *   public/data/api/courses/{code}.json  everything on one course, for the Worker (edge/built-file.ts)
 *   public/data/api/courses-latest/{code}.json  its latest offering only, for current-semester reads
 *   public/data/api/vacancy-codes.json   the vacancy sweep only
 *   public/data/api/calendar.json        open data only (/developers/api/files)
 *   public/data/api/programme-au/*.json  open data only (/developers/api/files)
 *   src/data/site-changes.json           the changelog and the change counts (build-changes.mts)
 *   src/data/api/semesters.json          bundled by src/lib/semesters.ts and exams/index.astro
 *
 * indexes/{sem}.json and exams/{sem}.json aren't reshaped, only
 * re-serialized: the raw src/data/api files are already in the exact shape
 * the client fetches (they predate this whole data layer), but they're
 * space-formatted (Python's json.dump default) and these are fetched by the
 * client, so writing them back out through JSON.stringify to minify is worth
 * the read. Every semester with a metadata file is included, even 2014_S,
 * whose metadata file is empty (0 modules) — this loop runs on file
 * existence, not on having offerings.
 */

import fs from "fs/promises"
import fsSync from "fs"
import path from "path"

import { writeSiteChanges } from "./build-changes.mts"
import { getLastDataUpdate } from "../src/lib/server/data-updates.ts"
import { slimCourse } from "../src/lib/course-file.ts"
import { deriveCategories, deriveFaculty } from "../src/lib/course-rules.ts"
import * as json from "../src/lib/server/db/json-source.ts"
import { shownCategories } from "../src/lib/module-labels.ts"
import {
  codeToSem,
  CURRENT_SEMESTER,
  isCurrentSemester,
  portalSemesterName,
  CURRENT_SEM,
  type SemesterKey
} from "../src/lib/semester-terms.ts"
import type {
  DataStatus,
  ModulesFile,
  RandomSample,
  SearchDescriptions,
  SearchFile
} from "../src/types/data.ts"
import type { AllModule } from "../src/types/mods.ts"

const ROOT = path.join(import.meta.dirname, "..")
const SRC_DATA = path.join(ROOT, "src/data/api")
const PUBLIC_DATA = path.join(ROOT, "public/data/api")

const write = (p: string, value: unknown) => fs.writeFile(p, JSON.stringify(value))

const WRITE_CONCURRENCY = 64

/** Run async work over items with at most `limit` in flight. */
async function mapConcurrent<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>
) {
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++]!
      await fn(item)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker())
  )
}

/**
 * One entry per module code, taken from its latest offering (the current one
 * when it runs now, else its newest) — the payload behind /mods and the module search.
 *
 * Exactly the AllModule shape in src/types/mods.ts and nothing more. It used
 * to carry the whole metadata record: every restriction field, the
 * description, the prerequisite nesting, and the raw `searchKeys` programme
 * codes, none of which the list view reads. searchKeys in particular was
 * shipped to the browser only to be re-parsed on every card render and every
 * filter pass to work out faculty and category — both are computed once here
 * instead.
 *
 * The full record is still available per module, in courses/{code}.json.
 *
 * The objective flags below are present only when true or set, so a missing
 * field means "not known to be true". They are worked out here so the client
 * never has to load the exam timetable just to know whether a module has an
 * exam. `categories` is NTU's own list: whether a module is a BDE is for isBde
 * in src/lib/module-labels.ts to say.
 */
function buildModules(): ModulesFile {
  const indexes = json.readIndexes(CURRENT_SEM)
  const modules = json.latestOfferings().map((o) => {
    const searchKeys = o.raw.searchKeys ?? []
    const module: AllModule = {
      code: o.code,
      title: o.raw.title,
      au: o.raw.au,
      faculty: deriveFaculty(searchKeys),
      categories: deriveCategories(searchKeys),
      latestYear: o.year,
      latestSemester: o.semester,
      isCurrentSemester: isCurrentSemester(o.year, o.semester)
    }
    if (o.raw.notAvailableToProgramme !== undefined) {
      module.notAvailableToProgramme = o.raw.notAvailableToProgramme
    }
    if (o.raw.notOfferedAsBde === "true") module.notOfferedAsBde = true
    if (o.raw.prerequisite === undefined) module.noPrerequisites = true
    if (o.raw.gradeType !== undefined) module.gradeType = o.raw.gradeType
    if (
      module.isCurrentSemester &&
      Object.keys(indexes[o.code] ?? {}).length < 2
    ) {
      module.oneIndex = true
    }

    // Memoised per semester in json-source, so the whole current semester is one
    // read, plus one for each older semester that a module has not been offered
    // since. With no timetable for the semester's courses both stay unset.
    if (json.readExams(o.sem)[o.code]) module.hasExam = true
    else if (json.examsCoverCourses(o.sem)) module.noExam = true
    return module
  })

  return { modules }
}

/**
 * The lazy search file: code -> [title, description] for the semester `/mods`
 * is showing. Kept apart from modules.json because the MCP server holds that
 * file in memory and does not need the descriptions, while the client fetches
 * this one only on the first non-code search.
 */
function buildSearchIndex(
  sem: string,
  metadata: Record<string, { title: string; description?: string }>
): SearchFile {
  const modules: SearchDescriptions = {}
  for (const code of Object.keys(metadata).sort()) {
    const entry = metadata[code]
    modules[code] = [entry.title, entry.description ?? ""]
  }
  return { semester: sem, modules }
}

/** 200 sampled modules with one real timetabled slot each, for the settings preview. */
function buildRandomSamples(
  sem: string,
  metadata: Record<string, { title: string; au: number }>
) {
  const indexes = json.readIndexes(sem)

  // Group by module, then pick one module at a time so a module with many
  // slots is not over-represented — matching the previous one-sample-per-module
  // behaviour.
  const byCode = new Map<string, Array<{ indexKey: string; slot: Index }>>()
  for (const code of Object.keys(indexes).sort()) {
    for (const indexKey of Object.keys(indexes[code]).sort()) {
      for (const slot of indexes[code][indexKey]) {
        if (slot.day == null || slot.day === 0) continue
        let list = byCode.get(code)
        if (!list) byCode.set(code, (list = []))
        list.push({ indexKey, slot })
      }
    }
  }

  const codes = [...byCode.keys()].sort(() => Math.random() - 0.5)
  const samples: RandomSample[] = []
  for (const code of codes) {
    if (samples.length >= 200) break
    const list = byCode.get(code)!
    const { indexKey, slot } = list[Math.floor(Math.random() * list.length)]
    const meta = metadata[code]
    samples.push({
      code,
      title: meta.title,
      au: meta.au,
      indexKey,
      index: slot
    })
  }
  return samples
}

/**
 * What the site currently covers, for the semester popover in the navbar
 * (semester-status.tsx). Same numbers as the FAQ's "What semester is currently
 * available?": modules and indexes for the current semester,
 * exams for every semester of the newest academic year that has any.
 * `categories` counts this semester's modules per type (BDE, core...) for the
 * navbar's Mods menu, matching what /mods shows for that filter.
 */
function buildStatus(
  current: SemesterKey,
  modules: AllModule[]
): DataStatus {
  const categories: Record<string, number> = {}
  for (const m of modules) {
    if (!m.isCurrentSemester) continue
    for (const c of shownCategories(m)) categories[c] = (categories[c] ?? 0) + 1
  }
  const indexFile = json.readIndexes(current.sem) as Record<
    string,
    Record<string, unknown>
  >
  const codes = Object.keys(
    json.getAllModuleMetadata(current.year, current.semester)
  )
  const indexes = codes.reduce(
    (sum, code) => sum + Object.keys(indexFile[code] ?? {}).length,
    0
  )
  const withExams = json.semestersWithExams()
  const exams = withExams
    .filter((s) => s.year === withExams[0]?.year)
    .sort((a, b) => a.sortKey - b.sortKey)
    .map((s) => ({
      year: s.year,
      semester: s.semester,
      count: Object.keys(json.readExams(s.sem)).length
    }))
  return {
    year: current.year,
    semester: current.semester,
    modules: codes.length,
    indexes,
    exams,
    categories,
    updated: getLastDataUpdate()
  }
}

/**
 * The semester catalogue, the current semester first and then newest first,
 * restricted to semesters that actually have offerings.
 *
 * Names are carried forward from the currently committed semesters.json
 * (itself last written by this same function) rather than re-derived, so a
 * name never changes underneath a semester once set. Anything not already
 * named — a semester this file has never listed before — falls back to
 * portalSemesterName().
 */
function buildSemesters() {
  const existing = JSON.parse(
    fsSync.readFileSync(path.join(SRC_DATA, "semesters.json"), "utf-8")
  ) as Array<{ code: string; name: string }>
  const namesBySem = new Map(
    existing.map((s) => [codeToSem(s.code), s.name])
  )

  return json.semestersWithOfferings().map((s) => ({
    code: s.code,
    name: namesBySem.get(s.sem) ?? portalSemesterName(s.year, s.semester)
  }))
}

async function main() {
  if (process.argv.includes("--site-changes-only")) {
    await fs.mkdir(PUBLIC_DATA, { recursive: true })
    await writeSiteChanges()
    console.log("Done.")
    return
  }

  console.log("Building static data from src/data/api...")

  const current = CURRENT_SEMESTER
  console.log(`  current semester: ${current.sem}`)

  const allSems = fsSync
    .readdirSync(path.join(SRC_DATA, "metadata"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))

  // Loaded once through json-source's cache; reused for the search index and
  // random samples instead of reading and parsing the metadata file again.
  const currentMetadata = json.getAllModuleMetadata(current.year, current.semester)

  // From nothing, so a file for a course or semester that is gone cannot stay.
  await fs.rm(PUBLIC_DATA, { recursive: true, force: true })
  for (const folder of [
    "indexes",
    "exams",
    "search",
    "courses",
    "courses-latest"
  ]) {
    await fs.mkdir(path.join(PUBLIC_DATA, folder), { recursive: true })
  }

  await mapConcurrent(allSems, WRITE_CONCURRENCY, async (sem) => {
    // Not a straight file copy: src/data/api is space-formatted (Python's
    // json.dump default), but the client fetches these, so re-serializing
    // through JSON.stringify to minify is worth the read.
    await Promise.all([
      write(
        path.join(PUBLIC_DATA, "indexes", `${sem}.json`),
        json.readIndexes(sem)
      ),
      write(path.join(PUBLIC_DATA, "exams", `${sem}.json`), json.readExams(sem))
    ])
  })
  console.log(`  Wrote ${allSems.length} indexes/*.json and ${allSems.length} exams/*.json`)

  const modules = buildModules()
  await write(path.join(PUBLIC_DATA, "modules.json"), modules)
  console.log(`  Built modules.json (${modules.modules.length} modules)`)

  await mapConcurrent(modules.modules, WRITE_CONCURRENCY, async ({ code }) => {
    const course = json.getCourse(code)
    if (!course) return
    await Promise.all([
      write(path.join(PUBLIC_DATA, "courses", `${code}.json`), course),
      write(
        path.join(PUBLIC_DATA, "courses-latest", `${code}.json`),
        slimCourse(course)
      )
    ])
  })
  console.log(
    `  Wrote ${modules.modules.length} courses/*.json and courses-latest/*.json`
  )

  // Every course, also one with no classes: NTU's vacancy page can list an
  // index that its class schedule leaves out.
  const vacancyCodes = Object.keys(json.readIndexes(current.sem)).sort()
  const vacancyTask = write(
    path.join(PUBLIC_DATA, "vacancy-codes.json"),
    vacancyCodes
  )

  // The academic calendar, as open data (the /calendar page reads it from src).
  const calendarTask = write(
    path.join(PUBLIC_DATA, "calendar.json"),
    JSON.parse(fsSync.readFileSync(path.join(SRC_DATA, "calendar.json"), "utf-8"))
  )

  // Programme AU requirements cohorts, as open data.
  const programmeAuSrcDir = path.join(SRC_DATA, "programme-au")
  const programmeAuTask = (async (): Promise<number | null> => {
    if (!fsSync.existsSync(programmeAuSrcDir)) return null
    const programmeAuFiles = fsSync
      .readdirSync(programmeAuSrcDir)
      .filter((f) => f.endsWith(".json"))
      .sort()
    const programmeAuOutDir = path.join(PUBLIC_DATA, "programme-au")
    await fs.mkdir(programmeAuOutDir, { recursive: true })
    await mapConcurrent(programmeAuFiles, WRITE_CONCURRENCY, async (file) => {
      await write(
        path.join(programmeAuOutDir, file),
        JSON.parse(
          fsSync.readFileSync(path.join(programmeAuSrcDir, file), "utf-8")
        )
      )
    })
    return programmeAuFiles.length
  })()

  const searchTask = (async () => {
    const searchIndex = buildSearchIndex(current.sem, currentMetadata)
    const searchBody = JSON.stringify(searchIndex)
    await fs.writeFile(
      path.join(PUBLIC_DATA, "search", `${current.sem}.json`),
      searchBody
    )
    return { searchIndex, searchBody }
  })()

  const samplesTask = (async () => {
    const samples = buildRandomSamples(current.sem, currentMetadata)
    await write(path.join(PUBLIC_DATA, "random-samples.json"), samples)
    return samples
  })()

  const statusTask = (async () => {
    const status = buildStatus(current, modules.modules)
    await write(path.join(PUBLIC_DATA, "status.json"), status)
    return status
  })()

  const semesterTask = (async () => {
    const semesterList = buildSemesters()
    await write(path.join(SRC_DATA, "semesters.json"), semesterList)
    return semesterList
  })()

  const [
    ,
    ,
    programmeAuCount,
    { searchIndex, searchBody },
    samples,
    status,
    semesterList
  ] = await Promise.all([
    vacancyTask,
    calendarTask,
    programmeAuTask,
    searchTask,
    samplesTask,
    statusTask,
    semesterTask
  ])

  console.log("  Wrote calendar.json")
  if (programmeAuCount !== null) {
    console.log(`  Wrote ${programmeAuCount} programme-au/*.json`)
  }
  console.log(
    `  Built search/${current.sem}.json (${Object.keys(searchIndex.modules).length} modules, ${(Buffer.byteLength(searchBody) / 1024).toFixed(0)} KB)`
  )
  console.log(`  Built random-samples.json (${samples.length} samples)`)
  console.log(
    `  Built status.json (${status.modules} modules, ${status.indexes} indexes, ${status.exams.length} exam semesters)`
  )
  console.log(
    `  Built semesters.json (${semesterList.length} semesters, latest ${semesterList[0].code})`
  )

  writeSiteChanges()

  console.log("Done.")
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
