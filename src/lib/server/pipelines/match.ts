/**
 * Whether the website, the archive of old course pages and the database hold
 * the same course data. Each keeps a hash per semester, made by
 * scripts/db/lib/versions.mjs from the files it was built or loaded from.
 */
import { semToCode } from "@/lib/semester-terms"

type Scope = "courses" | "exams"

/** By semester, "2026_2". */
export type Versions = Record<string, Record<Scope, string>>

export interface Load {
  sem: string
  scope: string
  loaded_at: string
  source_hash: string | null
}

const COPIES = {
  website: "The website is",
  database: "The database is",
  archive: "The old course pages are"
}

export interface SemesterMatch {
  sem: string
  /** "unknown": a copy does not say what it holds. */
  state: "same" | "different" | "unknown"
  /** Which copy is out of step, when the other two agree. */
  odd?: keyof typeof COPIES
}

const NOTHING = "2:none"
const SCOPES: Scope[] = ["courses", "exams"]

export async function readLoads(db: D1Database): Promise<Load[]> {
  const { results } = await db
    .prepare("SELECT sem, scope, loaded_at, source_hash FROM loads")
    .all<Load>()
  return results ?? []
}

function compare(
  website: string,
  database: string | null,
  archive: string | null
): Omit<SemesterMatch, "sem"> {
  if (database === null || archive === null) {
    const known = database ?? archive
    if (known === null || known === website) return { state: "unknown" }
    return {
      state: "different",
      odd: database === null ? "archive" : "database"
    }
  }
  if (website === database && website === archive) return { state: "same" }
  if (website === archive) return { state: "different", odd: "database" }
  if (website === database) return { state: "different", odd: "archive" }
  if (database === archive) return { state: "different", odd: "website" }
  return { state: "different" }
}

/** Newest semester first. `archive` is null when it does not say. */
export function matchSemesters(
  website: Versions,
  archive: Versions | null,
  loads: Load[]
): SemesterMatch[] {
  const sems = new Set([
    ...Object.keys(website),
    ...Object.keys(archive ?? {}),
    ...loads.map((load) => load.sem)
  ])
  return [...sems]
    .sort()
    .reverse()
    .map((sem) => {
      const scopes = SCOPES.map((scope) => {
        const load = loads.find((l) => l.sem === sem && l.scope === scope)
        // Loads from before this check have another kind of hash, or none.
        const known = !load || load.source_hash?.startsWith("2:")
        return compare(
          website[sem]?.[scope] ?? NOTHING,
          known ? (load?.source_hash ?? NOTHING) : null,
          archive ? (archive[sem]?.[scope] ?? NOTHING) : null
        )
      })
      const worst =
        scopes.find((s) => s.state === "different") ??
        scopes.find((s) => s.state === "unknown") ??
        scopes[0]
      return { sem, ...worst }
    })
}

const FIXES = {
  website: "Check the ntu-mods build on Cloudflare.",
  database: 'Use "Publish again" on /cmd.',
  archive: "Check the ntu-mods-archive build on Cloudflare."
}

/** What to tell the maintainer, or null when nothing differs. */
export function mismatchText(matches: SemesterMatch[]): string | null {
  const text = (["database", "website", "archive", undefined] as const)
    .map((odd) => {
      const sems = matches
        .filter((match) => match.state === "different" && match.odd === odd)
        .map((match) => semToCode(match.sem))
      if (!sems.length) return ""
      return odd
        ? `${COPIES[odd]} out of step with main for ${sems.join(", ")}. ${FIXES[odd]}`
        : `The website, the database and the old course pages all differ for ${sems.join(", ")}. ${FIXES.website}`
    })
    .filter(Boolean)
    .join(" ")
  return text || null
}

async function readJson<T>(
  fetcher: { fetch(url: string): Promise<Response> } | undefined,
  url: string
): Promise<T | null> {
  const res = await fetcher?.fetch(url)
  if (!res || res.status === 404) return null
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`)
  return (await res.json()) as T
}

/** Null for a copy that does not say, like the website in `pnpm dev`. */
export async function readVersions({
  ASSETS,
  ARCHIVE
}: Pick<WorkerEnv, "ASSETS" | "ARCHIVE">): Promise<{
  website: Versions | null
  archive: Versions | null
}> {
  const [website, manifest] = await Promise.all([
    readJson<Versions>(ASSETS, "https://assets/semester-versions.json"),
    readJson<{ semesters?: Versions }>(
      ARCHIVE,
      "https://archive/_archive-manifest.json"
    )
  ])
  return { website, archive: manifest?.semesters ?? null }
}
