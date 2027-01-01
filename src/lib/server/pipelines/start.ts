import {
  alreadyRan,
  lastDue,
  startedBySite,
  type Pipeline
} from "@/lib/pipelines"
import {
  startedAt,
  type GithubGet,
  type Runs,
  type WorkflowRun
} from "@/lib/server/pipelines/github"
import { isOn, type Switches } from "@/lib/server/pipelines/switches"

/**
 * Starts the refreshes. GitHub runs its schedules hours late, so the site
 * checks at the scheduled time and starts each one that is due, and the courses
 * once more when NTU's vacancy page lists classes the site does not have.
 * GitHub's own schedule is the fallback: scripts/pipeline.mjs does nothing
 * there when the site was first.
 */

const HOUR = 3_600_000
/** Between a refresh and one for new classes, as they come a few at a time. */
const NEW_CLASSES_WAIT_MS = 3 * HOUR
/** An older reading can hold classes NTU has dropped since. */
const READING_FRESH_MS = 24 * HOUR
/** One every three hours for the two weeks that /cmd shows. */
const SITE_STARTS_KEPT = 112
/** The site checks everything else first, and GitHub takes a moment. */
const RUN_BEGINS_WITHIN_MS = HOUR / 6

export interface Starts {
  /** When each pipeline last started, as far as the site saw or did it. */
  at: Record<string, number>
  /** When the site itself started each one, oldest first. */
  bySite: Record<string, number[]>
  /** "MA1700:23397" -> when the vacancy page first listed it without the site. */
  newClasses: Record<string, number>
  /** Kept until a start works again. */
  failing: { since: number; error: string } | null
}

export interface StartDeps {
  db: D1Database
  github: GithubGet
  /** The semester the vacancy sweep reads, as "2026_2". */
  sem: string
  /** Starts a workflow. Missing without GITHUB_RUN_TOKEN. */
  start?: (workflow: string) => Promise<void>
  /** This deployment's classes of `sem`, by course and index. */
  classes: () => Promise<Record<string, Record<string, unknown>> | null>
}

/**
 * What started a run. To GitHub, one the site started looks the same as one a
 * person did, so the site's own starts of that pipeline tell them apart.
 */
export function startedBy(
  run: WorkflowRun,
  siteStarts: number[] = []
): "github" | "site" | "hand" {
  if (run.event !== "workflow_dispatch") return "github"
  const begun = startedAt(run)
  return siteStarts.some(
    (at) => begun >= at && begun - at < RUN_BEGINS_WITHIN_MS
  )
    ? "site"
    : "hand"
}

/** Classes on NTU's vacancy page that the site does not have. */
async function findNewClasses(
  { db, sem, classes }: StartDeps,
  known: Starts["newClasses"],
  now: number
): Promise<Starts["newClasses"]> {
  const ours = await classes()
  if (!ours) return known
  const { results = [] } = await db
    .prepare("SELECT code, data FROM vacancy_latest WHERE sem = ?1 AND at > ?2")
    .bind(sem, now - READING_FRESH_MS)
    .all<{ code: string; data: string }>()
  const missing = results.flatMap(({ code, data }) =>
    // A course the site no longer has was dropped by NTU.
    ours[code]
      ? Object.keys(JSON.parse(data) as object)
          .filter((index) => !(index in ours[code]))
          .map((index) => `${code}:${index}`)
      : []
  )
  return Object.fromEntries(missing.map((key) => [key, known[key] ?? now]))
}

/** For /cmd, or undefined when the site has every class. */
export function newClassesText({ newClasses }: Starts): string | undefined {
  const keys = Object.keys(newClasses)
  if (!keys.length) return undefined
  const codes = [...new Set(keys.map((key) => key.split(":")[0]))]
  const more = codes.length > 5 ? ` and ${codes.length - 5} more` : ""
  return `NTU's vacancy page lists indexes the site has no class times for, in ${codes.slice(0, 5).join(", ")}${more}.`
}

export async function startPipelines(
  deps: StartDeps,
  pipelines: Pipeline[],
  switches: Switches,
  /** When each pipeline last worked, or was added. Left out when not known. */
  lastRun: Record<string, number>,
  previous: Starts | undefined,
  now: number
): Promise<Starts> {
  const at = { ...previous?.at }
  const bySite = { ...previous?.bySite }
  let newClasses = previous?.newClasses ?? {}
  let error: string | undefined
  let startedAny = false
  try {
    newClasses = await findNewClasses(deps, newClasses, now)
  } catch (error) {
    console.error("[pipelines] new classes", error)
  }
  if (!deps.start) return { at, bySite, newClasses, failing: null }

  for (const pipeline of pipelines) {
    const { id, workflow, schedule } = pipeline
    if (!workflow || !startedBySite(pipeline) || !isOn(pipeline, switches))
      continue
    if (!(id in lastRun)) continue
    // Switching it on again waits for its next time, as /cmd says.
    const last = Math.max(at[id] ?? 0, lastRun[id], switches.get(id)?.at ?? 0)
    try {
      let wanted =
        id === "courses" &&
        now - last >= NEW_CLASSES_WAIT_MS &&
        Object.values(newClasses).some((seen) => seen > last)
      if (!wanted && !alreadyRan(pipeline, last, now)) {
        // It may be running now, or have failed: neither is a good run yet.
        const { workflow_runs: runs = [] } = await deps.github<Runs>(
          `/actions/workflows/${workflow}/runs?branch=main&per_page=1`
        )
        const begun = startedAt(runs[0])
        wanted = begun < (lastDue(schedule, now) ?? 0)
        if (!wanted) at[id] = begun
      }
      if (!wanted) continue
    } catch {
      // GitHub could not be read, which has its own alert. Tried again.
      continue
    }
    try {
      await deps.start(workflow)
      at[id] = now
      bySite[id] = [...(bySite[id] ?? []), now].slice(-SITE_STARTS_KEPT)
      startedAny = true
    } catch (failed) {
      error = failed instanceof Error ? failed.message : String(failed)
    }
  }
  // One that starts does not hide another that cannot.
  const before = previous?.failing ?? null
  const failing =
    error !== undefined
      ? { since: before?.since ?? now, error }
      : startedAny
        ? null
        : before
  return { at, bySite, newClasses, failing }
}
