/**
 * Whether the website and the archive of old course pages hold the same course
 * data. Each keeps a hash per semester, made by scripts/semester-versions.mjs
 * from the files it was built from. That both match main is checked daily by
 * scripts/verify-archive.mjs.
 */
import { semToCode } from "@/lib/semester-terms"
import { readBuiltFile } from "@/lib/server/edge/built-file"

/** By semester, "2026_2". */
export type Versions = Record<string, { courses: string; exams: string }>

export interface SemesterMatch {
  sem: string
  /** "unknown": the archive does not say what it holds. */
  state: "same" | "different" | "unknown"
}

/** Newest semester first. `archive` is null when it does not say. */
export function matchSemesters(
  website: Versions,
  archive: Versions | null
): SemesterMatch[] {
  const sems = new Set([...Object.keys(website), ...Object.keys(archive ?? {})])
  return [...sems]
    .sort()
    .reverse()
    .map((sem) => {
      if (!archive) return { sem, state: "unknown" }
      const same =
        website[sem]?.courses === archive[sem]?.courses &&
        website[sem]?.exams === archive[sem]?.exams
      return { sem, state: same ? "same" : "different" }
    })
}

/** What to tell the maintainer, or null when nothing differs. */
export function mismatchText(matches: SemesterMatch[]): string | null {
  const sems = matches
    .filter((match) => match.state === "different")
    .map((match) => semToCode(match.sem))
  if (!sems.length) return null
  return `The website and the old course pages hold different data for ${sems.join(", ")}. Check the ntu-mods and ntu-mods-archive builds on Cloudflare.`
}

/** Null for a copy that does not say, like the website in `pnpm dev`. */
export async function readVersions(archive: WorkerEnv["ARCHIVE"]): Promise<{
  website: Versions | null
  archive: Versions | null
}> {
  const [website, res] = await Promise.all([
    readBuiltFile<Versions>("/semester-versions.json"),
    archive?.fetch("https://archive/_archive-manifest.json")
  ])
  if (!res || res.status === 404) return { website, archive: null }
  if (!res.ok) throw new Error(`The archive answered HTTP ${res.status}`)
  const manifest = (await res.json()) as { semesters?: Versions }
  return { website, archive: manifest.semesters ?? null }
}
