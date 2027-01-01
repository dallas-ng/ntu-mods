// Programme AU & degree-progress tools behind /mcp and WebMCP, kept in their
// own module so /mcp isolates that only serve module/vacancy/exam calls do not
// eagerly parse the ~833 KB programme-au cohort data.

import { siteConfig } from "@/config/site"
import { programmeAuArgs, type Args } from "@/lib/mcp/validate"
import {
  computeBucketTargets,
  formatProgrammeDisplayName,
  getProgrammeAuCohort,
  searchProgrammes,
  type ProgrammeAuEntry,
  type ProgrammeCategory
} from "@/lib/programme-au"
import { queryProgrammeAu } from "@/lib/programme-au-query"
import { ToolError } from "@/lib/webmcp/core"

const page = (path: string) => `${siteConfig.url}${path}`

/** Get_programme_au tool result shared by /mcp and WebMCP. */
export function programmeAuToolResult(args: Args) {
  return queryProgrammeAu(programmeAuArgs(args))
}

/**
 * Never matched by exact name: they reuse ordinary degree names, so "Computer
 * Science" would mean TAISP. Students pass the id instead.
 */
const SCHOLAR_CATEGORIES = new Set<ProgrammeCategory>([
  "cn-yang",
  "usp",
  "taisp",
  "ngl"
])

/** An exact id, or a name that points to one programme. */
function findProgramme(
  programmes: ProgrammeAuEntry[],
  value: unknown
): ProgrammeAuEntry {
  // Ids and full names can be longer than a search query may be.
  const wanted = programmeAuArgs({ id: value }).id?.toLowerCase()
  if (!wanted)
    throw new ToolError("programme needs an id or a name.", "invalid_input")
  const byId = programmes.find((p) => p.id === wanted)
  if (byId) return byId
  const byName = programmes.filter(
    (p) =>
      !SCHOLAR_CATEGORIES.has(p.category) &&
      formatProgrammeDisplayName(p).toLowerCase() === wanted
  )
  if (byName.length === 1) return byName[0]
  const { query } = programmeAuArgs({ query: value })
  const matches = searchProgrammes(programmes, query, { includeTbc: true })
  if (matches.length === 1) return matches[0]
  if (matches.length === 0) {
    throw new ToolError(
      `No programme matches "${query}". Use get_programme_au to search.`,
      "not_found"
    )
  }
  throw new ToolError(
    `"${query}" matches ${matches.length} programmes. Pass one of these ids: ${matches
      .slice(0, 8)
      .map((p) => p.id)
      .join(", ")}${matches.length > 8 ? ", ..." : ""}.`,
    "ambiguous_programme"
  )
}

const TBC_NOTE = "NTU has not published the AU numbers for this programme yet."

const PROGRESS_BUCKETS = [
  ["core", "coreCompleted"],
  ["majorPe", "majorPeCompleted"],
  ["icc", "iccCompleted"],
  ["bde", "bdeCompleted"]
] as const

export function degreeProgressResult(args: Args) {
  const { cohort, noPhysics } = programmeAuArgs({
    cohort: args.cohort,
    noPhysics: args.noPhysics
  })
  // Rejects an unknown cohort with the same error as get_programme_au.
  const file = getProgrammeAuCohort(
    queryProgrammeAu({ cohort, limit: 0 }).cohort
  )
  const entry = findProgramme(file.programmes, args.programme)
  if (entry.flags.isTbc)
    throw new ToolError(
      `${formatProgrammeDisplayName(entry)}: ${TBC_NOTE}`,
      "not_offered"
    )
  const targets = computeBucketTargets(entry, { noPhysics })
  const buckets = PROGRESS_BUCKETS.map(([bucket, input]) => {
    const completed = args[input]
    if (
      typeof completed !== "number" ||
      !Number.isFinite(completed) ||
      completed < 0 ||
      completed > 300
    )
      throw new ToolError(
        `${input} must be an AU count from 0 to 300.`,
        "invalid_input"
      )
    const required = targets[bucket]
    return {
      bucket,
      required,
      completed,
      remaining: Math.max(0, required - completed),
      // Extra AU in one bucket do not clear another.
      extra: Math.max(0, completed - required)
    }
  })
  return {
    programme: { id: entry.id, name: formatProgrammeDisplayName(entry) },
    cohort: file.cohort,
    totalRequired: targets.total,
    remaining: buckets.reduce((sum, b) => sum + b.remaining, 0),
    buckets,
    ...(targets.scholar > 0 ? { scholarAuNotChecked: targets.scholar } : {}),
    note: `Unofficial. Uses the ${file.label} intake's requirements, and other intakes can differ. The official Degree Audit has the final say.`,
    sourceUrl: file.sourceUrl,
    url: page("/tools/degree-audit")
  }
}
