/**
 * Every published data file the browser reads. Read them through here, never
 * with `fetch`, so a page holds one copy and a failure is always reported.
 */
import type {
  DataStatus,
  ModulesFile,
  RandomSample,
  SearchDescriptions,
  SearchFile,
  SeasonExams,
  SeasonIndexes
} from "@/types/data"
import type { AllModule } from "@/types/mods"
import { dataFile } from "@/lib/data-file"
import { parseSem } from "@/lib/semester-terms"

const semesterDetails = (sem: string) => {
  const { year, semester } = parseSem(sem)
  return { year, semester }
}

/** Every course's exam, keyed by semester ("2026_2"). */
export const examsFile = dataFile<SeasonExams>({
  errorName: "exams_fetch",
  errorDetails: semesterDetails,
  url: (sem) => `/data/api/exams/${sem}.json`,
  // This semester has no file yet. Empty, not an error.
  missing: {}
})

/** Every course's classes, keyed by semester ("2026_2"). Over 1 MB. */
export const indexesFile = dataFile<SeasonIndexes>({
  errorName: "indexes_fetch",
  errorDetails: semesterDetails,
  url: (sem) => `/data/api/indexes/${sem}.json`,
  missing: {}
})

/** Titles and descriptions, keyed by semester ("2026_2"). About 0.75 MB. */
export const searchFile = dataFile<SearchDescriptions, Partial<SearchFile>>({
  errorName: "search_index_fetch",
  errorDetails: (semester) => ({ semester }),
  url: (sem) => `/data/api/search/${sem}.json`,
  read: (file) => file.modules ?? {}
})

/** Every course the site has, from its latest offering. */
export const modulesFile = dataFile<AllModule[], Partial<ModulesFile>>({
  errorName: "modules_fetch",
  url: () => "/data/api/modules.json",
  // A copy a browser saved before AU became a number still holds "3.0".
  read: (file) =>
    (file.modules ?? []).map((module) => ({ ...module, au: Number(module.au) }))
})

/** What the site covers today, for the menus. */
export const statusFile = dataFile<DataStatus>({
  errorName: "status_fetch",
  url: () => "/data/api/status.json"
})

/** One real class each from up to 200 courses, for the settings preview. */
export const samplesFile = dataFile<RandomSample[]>({
  errorName: "random_samples_fetch",
  url: () => "/data/api/random-samples.json"
})
