import { PIPELINES, type Pipeline } from "@/lib/pipelines"
import { ntuVacancyPageOpen, vacancyMode } from "@/lib/vacancy/schedule"
import {
  failedSteps,
  headLabel,
  type GithubGet,
  type Jobs,
  type PullRequest,
  type WorkflowRun
} from "@/lib/server/pipelines/github"
import type { Breaker } from "@/lib/server/vacancy/sweep"

/**
 * Checks every pipeline in pipelines/registry.json and emails once when one
 * breaks and once when it recovers. Runs from the Worker's cron, so it does not
 * depend on GitHub Actions; the daily live site check on GitHub makes sure it
 * is still running.
 */

const HOUR = 3_600_000
/** A pull request waiting longer than this gets one email. */
const PR_WAIT_MS = 24 * HOUR
/** GitHub has short outages; only a long one is worth an email. */
const GITHUB_DOWN_MS = 3 * HOUR
/** The end of data-refresh.yml and calendar-refresh.yml names its reason. */
const NTU_DOWN_STEP = "Scrape failed: NTU"
const BLOCKED_STEP = "Scrape failed: new data was blocked"

export interface Problem {
  /** "courses:failed": stays the same while the problem lasts. */
  key: string
  pipeline: string
  /** "Courses and exams" */
  name: string
  text: string
  url?: string
  since: number
}

export interface Health {
  id: string
  state:
    | "ok"
    | "ntu-down"
    | "failed"
    | "stale"
    /** Nothing to check now: paused for the season, or never run yet. */
    | "waiting"
    | "manual"
    | "off"
    /** GitHub or the database could not be read. */
    | "unknown"
  lastOkAt: number | null
  detail?: string
  url?: string
}

export interface WatchdogState {
  at: number
  problems: Problem[]
  /** What the last email that got through said was broken. */
  notified: Problem[]
  health: Health[]
  /** When each pipeline was first checked, so a new one is not overdue. */
  firstSeen: Record<string, number>
  githubFailingSince: number | null
  emailError: string | null
}

export interface WatchdogDeps {
  db: D1Database
  github: GithubGet
  /** Throws when the email could not be sent. */
  send: (subject: string, text: string) => Promise<void>
  /** The semester the vacancy sweep reads, as "2026_2". */
  sem: string
  vacancySweepDisabled: boolean
  pipelines?: Pipeline[]
}

interface Checked {
  health: Health
  problem?: { kind: string; text: string; url?: string }
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const hours = (ms: number) => {
  const n = Math.floor(ms / HOUR)
  return n < 48 ? `${n} hours` : `${Math.floor(n / 24)} days`
}

const STATE_SQL = "SELECT value FROM vacancy_state WHERE key = 'watchdog'"
const SAVE_STATE_SQL = `INSERT INTO vacancy_state (key, value) VALUES ('watchdog', ?1)
  ON CONFLICT (key) DO UPDATE SET value = excluded.value`

export async function readWatchdogState(
  db: D1Database
): Promise<WatchdogState | null> {
  const row = await db.prepare(STATE_SQL).first<{ value: string }>()
  return row ? (JSON.parse(row.value) as WatchdogState) : null
}

export async function saveWatchdogState(
  db: D1Database,
  state: WatchdogState
): Promise<void> {
  await db.prepare(SAVE_STATE_SQL).bind(JSON.stringify(state)).run()
}

async function newestRun(
  github: GithubGet,
  workflow: string,
  status: "success" | "failure"
): Promise<WorkflowRun | undefined> {
  // Asked for one result at a time: the live site check is skipped on every
  // unrelated check, which would push real runs off a plain list.
  const data = await github<{ workflow_runs?: WorkflowRun[] }>(
    `/actions/workflows/${workflow}/runs?branch=main&status=${status}&per_page=1`
  )
  return data.workflow_runs?.[0]
}

const startedAt = (run: WorkflowRun | undefined) =>
  run ? Date.parse(run.run_started_at) : 0

function overdue(
  pipeline: Pipeline,
  lastOkAt: number | null,
  firstSeen: number,
  now: number
): Checked | null {
  const age = now - (lastOkAt ?? firstSeen)
  if (pipeline.maxAgeHours === null || age <= pipeline.maxAgeHours * HOUR)
    return null
  const text = `No good run for ${hours(age)}. The limit is ${hours(pipeline.maxAgeHours * HOUR)}.`
  return {
    health: { id: pipeline.id, state: "stale", lastOkAt, detail: text },
    problem: { kind: "stale", text }
  }
}

async function checkWorkflow(
  pipeline: Pipeline & { workflow: string },
  github: GithubGet,
  firstSeen: number,
  now: number
): Promise<Checked> {
  const { id, workflow } = pipeline
  const [good, bad] = await Promise.all([
    newestRun(github, workflow, "success"),
    newestRun(github, workflow, "failure")
  ])
  const lastOkAt = good ? startedAt(good) : null
  if (bad && startedAt(bad) > startedAt(good)) {
    const jobs = await github<Jobs>(`/actions/runs/${bad.id}/jobs`)
    const step = failedSteps(jobs)[0]?.name
    const ntuDown = step?.startsWith(NTU_DOWN_STEP) ?? false
    const text = ntuDown
      ? "NTU's site was down, so there is no new data. It tries again at the next run."
      : step === BLOCKED_STEP
        ? "New data failed the checks and was blocked. The site keeps the last good data."
        : `The last run failed${step ? ` at "${step}"` : ""}.`
    const kind = ntuDown ? "ntu-down" : "failed"
    return {
      health: { id, state: kind, lastOkAt, detail: text, url: bad.html_url },
      problem: { kind, text, url: bad.html_url }
    }
  }
  return (
    overdue(pipeline, lastOkAt, firstSeen, now) ?? {
      health: {
        id,
        state: good ? "ok" : "waiting",
        lastOkAt,
        detail: good ? undefined : "Has not run yet.",
        url: good?.html_url
      }
    }
  )
}

/** Null when it is too early or too late in the day to tell. */
async function checkVacancies(
  pipeline: Pipeline,
  { db, sem, vacancySweepDisabled }: WatchdogDeps,
  firstSeen: number,
  now: number
): Promise<Checked | null> {
  const { id } = pipeline
  const [latest, breakerRow] = await Promise.all([
    db
      .prepare("SELECT MAX(at) AS at FROM vacancy_latest")
      .first<{ at: number | null }>(),
    db
      .prepare("SELECT value FROM vacancy_state WHERE key = 'breaker'")
      .first<{ value: string }>()
  ])
  const lastOkAt = latest?.at ?? null
  if (vacancySweepDisabled) {
    const detail = "VACANCY_SWEEP_DISABLED is set."
    return { health: { id, state: "off", lastOkAt, detail } }
  }
  if (vacancyMode(now, sem) === "off") {
    const detail = "Paused outside registration and term."
    return { health: { id, state: "waiting", lastOkAt, detail } }
  }
  const since = now - (pipeline.maxAgeHours ?? 0) * HOUR
  if (
    !ntuVacancyPageOpen(now) ||
    !ntuVacancyPageOpen(since) ||
    vacancyMode(since, sem) === "off"
  )
    return null
  const result = overdue(pipeline, lastOkAt, firstSeen, now)
  if (!result?.problem) return { health: { id, state: "ok", lastOkAt } }
  const breaker = breakerRow
    ? (JSON.parse(breakerRow.value) as Partial<Breaker>)
    : {}
  if (breaker.mismatches)
    result.problem.text += " NTU's page is showing another semester."
  else if ((breaker.pausedUntil ?? 0) > now)
    result.problem.text += " NTU's page keeps failing, so reading it is paused."
  result.health.detail = result.problem.text
  return result
}

async function check(
  pipeline: Pipeline,
  deps: WatchdogDeps,
  firstSeen: number,
  now: number
): Promise<Checked | null> {
  const { id, workflow } = pipeline
  if (!pipeline.enabled) return { health: { id, state: "off", lastOkAt: null } }
  if (workflow)
    return checkWorkflow({ ...pipeline, workflow }, deps.github, firstSeen, now)
  if (id === "vacancies") return checkVacancies(pipeline, deps, firstSeen, now)
  return {
    health: {
      id,
      state: pipeline.runsOn === "manual" ? "manual" : "ok",
      lastOkAt: null
    }
  }
}

async function waitingPullRequests(
  pipelines: Pipeline[],
  github: GithubGet,
  now: number
) {
  const pulls = await github<PullRequest[]>("/pulls?state=open&per_page=100")
  return pipelines.flatMap(({ id, name, branch }) => {
    const pr =
      branch && pulls.find((pull) => pull.head.label === headLabel(branch))
    if (!pr) return []
    const age = now - Date.parse(pr.created_at)
    if (age < PR_WAIT_MS) return []
    return {
      key: `${id}:pr`,
      pipeline: id,
      name,
      text: `New data has waited ${hours(age)} for you to merge: ${pr.title}`,
      url: pr.html_url
    }
  })
}

const isWaiting = (problem: Problem) => problem.key.endsWith(":pr")

/** The email for what changed since the last one, or null for nothing new. */
export function alertEmail(
  notified: Problem[],
  current: Problem[]
): { subject: string; text: string } | null {
  const known = new Set(notified.map((p) => p.key))
  const open = new Set(current.map((p) => p.key))
  const broken = new Set(
    current.filter((p) => !isWaiting(p)).map((p) => p.pipeline)
  )
  const fresh = current.filter((p) => !known.has(p.key))
  // Merging a pull request needs no "fixed" email, and a pipeline that went
  // from one problem to another is not fixed.
  const fixed = notified.filter(
    (p) => !open.has(p.key) && !isWaiting(p) && !broken.has(p.pipeline)
  )
  if (!fresh.length && !fixed.length) return null
  const names = (problems: Problem[]) =>
    [...new Set(problems.map((p) => p.name))].join(", ")
  const lines = [
    ...fresh.flatMap((p) => [`${p.name}: ${p.text}`, p.url ?? "", ""]),
    ...fixed.map((p) => `${p.name}: working again.`),
    "",
    "All pipelines: https://ntumods.com/cmd"
  ]
  return {
    subject: fresh.every(isWaiting)
      ? fresh.length
        ? `NTUMods data is waiting for you: ${names(fresh)}`
        : `NTUMods fixed: ${names(fixed)}`
      : `NTUMods problem: ${names(fresh)}`,
    text: lines.join("\n").replace(/\n{3,}/g, "\n\n")
  }
}

export async function runWatchdog(
  deps: WatchdogDeps,
  now: number
): Promise<WatchdogState> {
  const pipelines = deps.pipelines ?? PIPELINES
  const previous = await readWatchdogState(deps.db)
  const firstSeen = Object.fromEntries(
    pipelines.map(({ id }) => [id, previous?.firstSeen[id] ?? now])
  )
  // One GitHub answer that cannot be read must neither raise nor clear a
  // problem, so whatever depends on it keeps its last known state.
  let githubError: string | null = null
  const github: GithubGet = async (path) => {
    try {
      return await deps.github(path)
    } catch (error) {
      githubError = errorMessage(error)
      throw error
    }
  }
  const before = previous?.problems ?? []
  const problems: Omit<Problem, "since">[] = []

  const health = await Promise.all(
    pipelines.map(async (pipeline): Promise<Health> => {
      const { id, name } = pipeline
      const old = previous?.health.find((h) => h.id === id)
      const keep = () =>
        problems.push(
          ...before.filter((p) => p.pipeline === id && !isWaiting(p))
        )
      try {
        const checked = await check(
          pipeline,
          { ...deps, github },
          firstSeen[id],
          now
        )
        if (!checked) {
          keep()
          return old ?? { id, state: "waiting", lastOkAt: null }
        }
        const { problem } = checked
        if (problem) {
          const { kind, text, url } = problem
          problems.push({ key: `${id}:${kind}`, pipeline: id, name, text, url })
        }
        return checked.health
      } catch (error) {
        keep()
        return {
          id,
          state: "unknown",
          lastOkAt: old?.lastOkAt ?? null,
          detail: errorMessage(error)
        }
      }
    })
  )

  try {
    problems.push(...(await waitingPullRequests(pipelines, github, now)))
  } catch {
    problems.push(...before.filter(isWaiting))
  }

  const githubFailingSince = githubError
    ? (previous?.githubFailingSince ?? now)
    : null
  if (githubFailingSince && now - githubFailingSince > GITHUB_DOWN_MS) {
    problems.push({
      key: "watchdog:github",
      pipeline: "watchdog",
      name: "Pipeline checks",
      text: `GitHub has not answered for ${hours(now - githubFailingSince)}, so runs cannot be checked. ${githubError}`
    })
  }

  const state: WatchdogState = {
    at: now,
    problems: problems.map((p) => ({
      ...p,
      since: before.find((old) => old.key === p.key)?.since ?? now
    })),
    notified: previous?.notified ?? [],
    health,
    firstSeen,
    githubFailingSince,
    emailError: previous?.emailError ?? null
  }
  const email = alertEmail(state.notified, state.problems)
  if (email) {
    try {
      await deps.send(email.subject, email.text)
      state.emailError = null
    } catch (error) {
      // Not marked as sent, so the next check tries again.
      state.emailError = errorMessage(error)
    }
  }
  if (!email || state.emailError === null) state.notified = state.problems
  await saveWatchdogState(deps.db, state)
  return state
}
