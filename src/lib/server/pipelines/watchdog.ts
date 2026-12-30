import { alreadyRan, lastDue, PIPELINES, type Pipeline } from "@/lib/pipelines"
import { ntuVacancyPageOpen, vacancyMode } from "@/lib/vacancy/schedule"
import {
  didNothing,
  didWork,
  failedSteps,
  headLabel,
  startedAt,
  workflowOf,
  type GithubGet,
  type Jobs,
  type PullRequest,
  type Runs,
  type WorkflowRun
} from "@/lib/server/pipelines/github"
import {
  matchSemesters,
  mismatchText,
  type SemesterMatch,
  type Versions
} from "@/lib/server/pipelines/match"
import {
  newClassesText,
  startPipelines,
  type StartDeps,
  type Starts
} from "@/lib/server/pipelines/start"
import {
  isOn,
  readSwitches,
  type Switches
} from "@/lib/server/pipelines/switches"
import type { Breaker } from "@/lib/server/vacancy/sweep"

/**
 * Checks every pipeline in pipelines/registry.json, starts the ones that are
 * due (start.ts), and emails when one breaks, once a week while it stays broken
 * and when it recovers. A failed run shows on /cmd only, because GitHub already
 * emails about it. Runs from the Worker's cron, so it does not depend on GitHub
 * Actions; the daily live site check on GitHub makes sure it is still running.
 */

const HOUR = 3_600_000
/** A pull request waiting longer than this gets one email. */
const PR_WAIT_MS = 24 * HOUR
/** GitHub has short outages; only a long one is worth an email. */
const GITHUB_DOWN_MS = 3 * HOUR
/** The two builds after a merge finish at different times. */
const MISMATCH_MS = HOUR
/** One failed start is tried again half an hour later. */
const START_FAILING_MS = HOUR
/** Whatever is still open this long after the last email is listed again. */
const REMIND_MS = 7 * 24 * HOUR
/** How often to ask GitHub when each pipeline's data last changed. */
const DATA_TIMES_MS = 6 * HOUR
/** A sweep already reading NTU's page when switched off still finishes. */
const SWEEP_MS = 5 * 60_000
/** A backup takes seconds. A stuck one must not hold up the other checks. */
const BACKUP_MS = 60_000
/** Each refresh workflow ends in a step that names why it failed. */
const SITE_DOWN_STEP = /^Scrape failed: (.+ site) is down$/
const REASONS: Record<string, string> = {
  "Scrape failed: new data was blocked":
    "The last run did not pass, so its data was blocked. The site keeps the last good data.",
  "Nothing ran: the live site could not be read":
    "The live site could not say whether this is switched on, so nothing ran. It tries again at the next run."
}
/** The ways GitHub ends a run that did not work, besides a failed step. */
const ENDINGS: Record<string, string> = {
  cancelled:
    "The last run was stopped before it finished, by hand or because it took too long.",
  timed_out: "The last run took too long, so GitHub stopped it.",
  startup_failure:
    "The last run could not start: GitHub could not read its workflow file."
}

export interface Problem {
  /** "courses:failed": stays the same while the problem lasts. */
  key: string
  pipeline: string
  /** "Courses and exams" */
  name: string
  text: string
  url?: string
  since: number
  /** GitHub emails about this itself, so it never causes an email here. */
  githubEmails?: boolean
}

export interface Health {
  id: string
  state:
    | "ok"
    | "ntu-down"
    | "failed"
    | "stale"
    /** The website and the archive hold different data. */
    | "mismatch"
    /** Nothing to check now: paused for the season, or never run yet. */
    | "waiting"
    | "manual"
    | "off"
    /** GitHub or the database could not be read. */
    | "unknown"
  lastOkAt: number | null
  detail?: string
  url?: string
  /** Checks in a row that failed, where one failure is not a problem yet. */
  failures?: number
}

/** An open pull request with new data. */
export interface WaitingData {
  pipeline: string
  number: number
  title: string
  url: string
  since: number
}

export interface WatchdogState {
  at: number
  problems: Problem[]
  /** What the last email that got through said was broken. */
  notified: Problem[]
  health: Health[]
  pulls: WaitingData[]
  /** When each pipeline's data on main last changed, and when that was read. */
  data: { at: number; changed: Record<string, number> }
  match: SemesterMatch[]
  mismatchSince: number | null
  /** When each pipeline was first checked, so a new one is not overdue. */
  firstSeen: Record<string, number>
  githubFailingSince: number | null
  starts: Starts
  /** When the last alert went out, or when checking began. */
  emailedAt: number
  emailError: string | null
}

export interface WatchdogDeps extends StartDeps {
  /** Throws when the email could not be sent. */
  send: (subject: string, text: string) => Promise<void>
  vacancySweepDisabled: boolean
  /** Which data the website and the archive were built from. */
  versions: () => Promise<{
    website: Versions | null
    archive: Versions | null
  }>
  /** Throws when MazeMap does not answer a known route. */
  checkRouter: () => Promise<void>
  /** Saves the vacancy history backup when due; returns when it was saved. */
  backUp: (due: number, now: number) => Promise<number>
  pipelines?: Pipeline[]
}

interface Reads extends WatchdogDeps {
  /** Read once for all pipelines. */
  badRuns: () => Promise<BadRuns>
}

interface Checked {
  health: Health
  problem?: Pick<Problem, "text" | "url" | "githubEmails"> & { kind: string }
}

/** What an earlier check and /cmd already say about a pipeline. */
interface Known {
  firstSeen: number
  /** The last run that did its work, from the check before this one. */
  lastOkAt: number | null
  /** When /cmd last switched it on or off; 0 when it never did. */
  switchedAt: number
  failures: number
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const hours = (ms: number) => {
  const n = Math.floor(ms / HOUR)
  if (n < 1) return "less than an hour"
  if (n === 1) return "1 hour"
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

// Both ask for one result at a time: the live site check is skipped on every
// unrelated check, which would push real runs off a plain list.
async function newestGood(
  github: GithubGet,
  workflow: string
): Promise<WorkflowRun | undefined> {
  const data = await github<Runs>(
    `/actions/workflows/${workflow}/runs?branch=main&status=success&per_page=1`
  )
  return data.workflow_runs?.[0]
}

type BadRuns = Map<string, WorkflowRun>

/** Each workflow's newest run that did not work. Few do, so one list is enough. */
async function newestBad(github: GithubGet): Promise<BadRuns> {
  const pages = await Promise.all(
    ["failure", ...Object.keys(ENDINGS)].map((status) =>
      github<Runs>(`/actions/runs?branch=main&status=${status}&per_page=100`)
    )
  )
  const newest: BadRuns = new Map()
  for (const run of pages.flatMap((page) => page.workflow_runs ?? [])) {
    const workflow = workflowOf(run)
    if (startedAt(run) > startedAt(newest.get(workflow)))
      newest.set(workflow, run)
  }
  return newest
}

function overdue(
  pipeline: Pipeline,
  lastOkAt: number | null,
  { firstSeen, switchedAt }: Known,
  now: number
): Checked | null {
  const age = now - Math.max(lastOkAt ?? firstSeen, switchedAt)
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
  { github, badRuns }: Reads,
  known: Known,
  now: number
): Promise<Checked> {
  const { id, workflow } = pipeline
  const [good, bad] = await Promise.all([
    newestGood(github, workflow),
    badRuns().then((runs) => runs.get(workflow))
  ])
  // GitHub's own late run passes by doing nothing when the site was first.
  const goodAt =
    good?.event === "schedule" &&
    alreadyRan(pipeline, known.lastOkAt, startedAt(good))
      ? (known.lastOkAt ?? 0)
      : startedAt(good)
  // Runs from before it was switched on may have done the same.
  const lastOkAt =
    goodAt > known.switchedAt
      ? goodAt
      : known.switchedAt
        ? known.lastOkAt
        : null
  if (bad && startedAt(bad) > goodAt && startedAt(bad) > known.switchedAt) {
    const jobs = await github<Jobs>(`/actions/runs/${bad.id}/jobs`)
    const step = failedSteps(jobs)[0]?.name
    const siteDown = SITE_DOWN_STEP.exec(step ?? "")?.[1]
    const text = siteDown
      ? `${siteDown} was down for some or all of the last run. It tries again at the next run.`
      : (REASONS[step ?? ""] ??
        ENDINGS[bad.conclusion ?? ""] ??
        `The last run failed${step ? ` at "${step}"` : ""}.`)
    const kind = siteDown ? "ntu-down" : "failed"
    return {
      health: { id, state: kind, lastOkAt, detail: text, url: bad.html_url },
      problem: {
        kind,
        text,
        url: bad.html_url,
        // Not for a run that was stopped or never started.
        githubEmails: bad.conclusion === "failure"
      }
    }
  }
  return (
    overdue(pipeline, lastOkAt, known, now) ?? {
      health: {
        id,
        state: lastOkAt ? "ok" : "waiting",
        lastOkAt,
        detail: lastOkAt ? undefined : "Has not run yet.",
        url: lastOkAt ? good?.html_url : undefined
      }
    }
  )
}

export async function latestReading(db: D1Database): Promise<number | null> {
  const row = await db
    .prepare("SELECT MAX(at) AS at FROM vacancy_latest")
    .first<{ at: number | null }>()
  return row?.at ?? null
}

/** Whether a pipeline switched off on /cmd really stopped. */
async function checkOff(
  pipeline: Pipeline,
  { db, github, badRuns }: Reads,
  { lastOkAt, switchedAt }: Known,
  now: number
): Promise<Checked> {
  const { id, workflow } = pipeline
  let last = lastOkAt
  const off = (detail: string, url?: string): Checked => ({
    health: { id, state: "off", lastOkAt: last, detail, url }
  })
  const ranAnyway = (url?: string): Checked => {
    const text = "It ran after you switched it off."
    return { ...off(text, url), problem: { kind: "ran-while-off", text, url } }
  }
  if (workflow) {
    const [good, bad] = await Promise.all([
      newestGood(github, workflow),
      badRuns().then((runs) => runs.get(workflow))
    ])
    const run = startedAt(bad) > startedAt(good) ? bad : good
    if (run && startedAt(run) > switchedAt) {
      const jobs = await github<Jobs>(`/actions/runs/${run.id}/jobs`)
      if (didNothing(jobs))
        return off("Confirmed. The last run did nothing.", run.html_url)
      if (run.conclusion === "success" || didWork(jobs))
        return ranAnyway(run.html_url)
    }
    return off("Not confirmed yet. The next run will show it.")
  }
  if (id === "vacancy-backup")
    return off("No backups are made while it is off.")
  if (id !== "vacancies") return off("Only saved routes are served.")
  const reading = await latestReading(db)
  last = reading
  if (reading !== null && reading > switchedAt + SWEEP_MS) return ranAnyway()
  return now > switchedAt + SWEEP_MS
    ? off("Confirmed. No readings since it was switched off.")
    : off("Not confirmed yet. The next check will show it.")
}

/** Null when it is too early or too late in the day to tell. */
async function checkVacancies(
  pipeline: Pipeline,
  { db, sem, vacancySweepDisabled }: WatchdogDeps,
  known: Known,
  now: number
): Promise<Checked | null> {
  const { id } = pipeline
  const [lastOkAt, breakerRow] = await Promise.all([
    latestReading(db),
    db
      .prepare("SELECT value FROM vacancy_state WHERE key = 'breaker'")
      .first<{ value: string }>()
  ])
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
  const result = overdue(pipeline, lastOkAt, known, now)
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

async function checkWalks(
  { id }: Pipeline,
  { checkRouter }: WatchdogDeps,
  known: Known,
  now: number
): Promise<Checked> {
  try {
    await checkRouter()
    return { health: { id, state: "ok", lastOkAt: now } }
  } catch (error) {
    const failures = known.failures + 1
    const { lastOkAt } = known
    if (failures === 1) {
      const detail = `One check failed, so it is checked again in half an hour. ${errorMessage(error)}`
      return { health: { id, state: "unknown", lastOkAt, detail, failures } }
    }
    const text = `New walking routes cannot be worked out. Routes already saved still show. ${errorMessage(error)}`
    return {
      health: { id, state: "failed", lastOkAt, detail: text, failures },
      problem: { kind: "failed", text }
    }
  }
}

async function checkVacancyBackup(
  pipeline: Pipeline,
  { backUp }: WatchdogDeps,
  known: Known,
  now: number
): Promise<Checked> {
  const { id } = pipeline
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const lastOkAt = await Promise.race([
      backUp(lastDue(pipeline.schedule, now) ?? 0, now),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("It took too long.")),
          BACKUP_MS
        )
      })
    ])
    return (
      overdue(pipeline, lastOkAt, known, now) ?? {
        health: { id, state: "ok", lastOkAt }
      }
    )
  } catch (error) {
    const text = `The weekly backup was not saved. It is tried again at the next check. ${errorMessage(error)}`
    return {
      health: { id, state: "failed", lastOkAt: known.lastOkAt, detail: text },
      problem: { kind: "failed", text }
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Whether new and old course pages show the same data. */
async function checkMatch(
  { versions }: WatchdogDeps,
  previous: WatchdogState | null,
  now: number
): Promise<Pick<WatchdogState, "match" | "mismatchSince">> {
  try {
    const { website, archive } = await versions()
    // Not a deployed build, so there is nothing to compare.
    if (!website) return { match: [], mismatchSince: null }
    const match = matchSemesters(website, archive)
    const wrong = match.some((m) => m.state === "different")
    return {
      match,
      mismatchSince: wrong ? (previous?.mismatchSince ?? now) : null
    }
  } catch {
    return {
      match: previous?.match ?? [],
      mismatchSince: previous?.mismatchSince ?? null
    }
  }
}

async function check(
  pipeline: Pipeline,
  deps: Reads,
  switches: Switches,
  known: Known,
  now: number
): Promise<Checked | null> {
  const { id, workflow } = pipeline
  if (!pipeline.enabled) {
    const detail = "Off in pipelines/registry.json."
    return { health: { id, state: "off", lastOkAt: known.lastOkAt, detail } }
  }
  if (!isOn(pipeline, switches)) return checkOff(pipeline, deps, known, now)
  if (workflow)
    return checkWorkflow({ ...pipeline, workflow }, deps, known, now)
  if (id === "vacancies") return checkVacancies(pipeline, deps, known, now)
  if (id === "walks") return checkWalks(pipeline, deps, known, now)
  if (id === "vacancy-backup")
    return checkVacancyBackup(pipeline, deps, known, now)
  return {
    health: {
      id,
      state: pipeline.runsOn === "manual" ? "manual" : "ok",
      lastOkAt: null
    }
  }
}

async function waitingData(
  pipelines: Pipeline[],
  github: GithubGet
): Promise<WaitingData[]> {
  const pulls = await github<PullRequest[]>("/pulls?state=open&per_page=100")
  return pipelines.flatMap(({ id, branch }) => {
    const pr =
      branch && pulls.find((pull) => pull.head.label === headLabel(branch))
    return pr
      ? {
          pipeline: id,
          number: pr.number,
          title: pr.title,
          url: pr.html_url,
          since: Date.parse(pr.created_at)
        }
      : []
  })
}

/** When the files each pipeline writes last changed on main. */
async function dataTimes(
  pipelines: Pipeline[],
  github: GithubGet
): Promise<Record<string, number>> {
  const times = await Promise.all(
    pipelines
      .filter((pipeline) => pipeline.approval === "pull-request")
      .map(async ({ id, writes }) => {
        const commits = await Promise.all(
          writes.map((file) =>
            github<{ commit: { committer: { date: string } } }[]>(
              `/commits?sha=main&per_page=1&path=${encodeURIComponent(file)}`
            )
          )
        )
        const at = commits.map(([last]) =>
          last ? Date.parse(last.commit.committer.date) : 0
        )
        return [id, Math.max(0, ...at)] as const
      })
  )
  return Object.fromEntries(times)
}

const isWaiting = (problem: Problem) => problem.key.endsWith(":pr")

/**
 * The email for what changed since the last one, or null for nothing new. It
 * also lists what is still open, which is all a reminder has to say.
 */
export function alertEmail(
  notified: Problem[],
  current: Problem[],
  now: number,
  remind = false
): { subject: string; text: string } | null {
  const known = new Set(notified.map((p) => p.key))
  const open = new Set(current.map((p) => p.key))
  const broken = new Set(
    current.filter((p) => !isWaiting(p)).map((p) => p.pipeline)
  )
  const fresh = current.filter((p) => !known.has(p.key) && !p.githubEmails)
  // Merging a pull request needs no "fixed" email, and a pipeline that went
  // from one problem to another is not fixed.
  const fixed = notified.filter(
    (p) => !open.has(p.key) && !isWaiting(p) && !broken.has(p.pipeline)
  )
  const still = current.filter((p) => known.has(p.key) || p.githubEmails)
  const unresolved = still.filter((p) => !p.githubEmails)
  const news = fresh.length + fixed.length > 0
  if (!news && !(remind && unresolved.length)) return null
  const names = (problems: Problem[]) =>
    [...new Set(problems.map((p) => p.name))].join(", ")
  const lines = [
    ...fresh.flatMap((p) => [`${p.name}: ${p.text}`, p.url ?? "", ""]),
    ...fixed.map((p) => `${p.name}: working again.`),
    "",
    ...(still.length ? ["Still open:", ""] : []),
    ...still.flatMap((p) => [
      // A waiting pull request says how long itself.
      `${p.name}: ${p.text}${isWaiting(p) ? "" : ` Open for ${hours(now - p.since)}.`}`,
      p.url ?? "",
      ""
    ]),
    "All pipelines: https://ntumods.com/cmd"
  ]
  return {
    subject: !news
      ? `NTUMods still needs you: ${names(unresolved)}`
      : !fresh.length
        ? `NTUMods fixed: ${names(fixed)}`
        : fresh.every(isWaiting)
          ? `NTUMods data is waiting for you: ${names(fresh)}`
          : `NTUMods problem: ${names(fresh)}`,
    text: lines.join("\n").replace(/\n{3,}/g, "\n\n")
  }
}

export async function runWatchdog(
  deps: WatchdogDeps,
  now: number
): Promise<WatchdogState> {
  const pipelines = deps.pipelines ?? PIPELINES
  const [previous, switches] = await Promise.all([
    readWatchdogState(deps.db),
    readSwitches(deps.db)
  ])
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
  let bad: Promise<BadRuns> | undefined
  const badRuns = () => (bad ??= newestBad(github))
  const before = previous?.problems ?? []
  const problems: Omit<Problem, "since">[] = []
  const { match, mismatchSince } = await checkMatch(deps, previous, now)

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
          { ...deps, github, badRuns },
          switches,
          {
            firstSeen: firstSeen[id],
            lastOkAt: old?.lastOkAt ?? null,
            switchedAt: switches.get(id)?.at ?? 0,
            failures: old?.failures ?? 0
          },
          now
        )
        if (!checked) {
          keep()
          return old ?? { id, state: "waiting", lastOkAt: null }
        }
        const mismatch = mismatchText(match)
        if (
          id === "live-check" &&
          checked.health.state !== "off" &&
          !checked.problem &&
          mismatch &&
          now - (mismatchSince ?? now) >= MISMATCH_MS
        ) {
          checked.health.state = "mismatch"
          checked.health.detail = mismatch
          checked.problem = { kind: "mismatch", text: mismatch }
        }
        const { problem } = checked
        if (problem) {
          const { kind, ...rest } = problem
          problems.push({ key: `${id}:${kind}`, pipeline: id, name, ...rest })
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

  let pulls = previous?.pulls ?? []
  try {
    pulls = await waitingData(pipelines, github)
  } catch {
    // Still the ones seen before.
  }
  for (const { pipeline: id, title, url, since } of pulls) {
    const age = now - since
    if (age < PR_WAIT_MS) continue
    problems.push({
      key: `${id}:pr`,
      pipeline: id,
      name: pipelines.find((p) => p.id === id)?.name ?? id,
      text: `New data has waited ${hours(age)} for you to merge: ${title}`,
      url
    })
  }

  let data = previous?.data ?? { at: 0, changed: {} }
  if (now - data.at >= DATA_TIMES_MS) {
    try {
      data = { at: now, changed: await dataTimes(pipelines, github) }
    } catch {
      // Tried again at the next check.
    }
  }

  const starts = await startPipelines(
    { ...deps, github },
    pipelines,
    switches,
    Object.fromEntries(
      health
        .filter((h) => h.state !== "unknown")
        .map((h) => [h.id, h.lastOkAt ?? firstSeen[h.id]])
    ),
    previous?.starts,
    now
  )
  const courses = health.find((h) => h.id === "courses" && h.state === "ok")
  if (courses) courses.detail = newClassesText(starts)
  if (starts.failing && now - starts.failing.since >= START_FAILING_MS) {
    problems.push({
      key: "starts:failed",
      pipeline: "starts",
      name: "Automatic starts",
      text: `The site cannot start pipelines, so they wait for GitHub's own schedule, which runs hours late. ${starts.failing.error}`
    })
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
    pulls,
    data,
    match,
    mismatchSince,
    firstSeen,
    githubFailingSince,
    starts,
    emailedAt: previous?.emailedAt ?? now,
    emailError: previous?.emailError ?? null
  }
  const news = alertEmail(
    state.notified,
    state.problems,
    now,
    now - state.emailedAt >= REMIND_MS
  )
  // The problem of a failed email may be gone, but /cmd says "Not sending"
  // until one gets through.
  const email =
    news ??
    (state.emailError
      ? {
          subject: "NTUMods alert emails work again",
          text: `An earlier email could not be sent: ${state.emailError}\n\nIf it was about a problem, that problem has ended. All pipelines: https://ntumods.com/cmd`
        }
      : null)
  if (email) {
    try {
      await deps.send(email.subject, email.text)
      state.emailError = null
      if (news) state.emailedAt = now
    } catch (error) {
      // Not marked as sent, so the next check tries again.
      state.emailError = errorMessage(error)
    }
  }
  if (!news || state.emailError === null)
    state.notified = state.problems.filter((p) => !p.githubEmails)
  await saveWatchdogState(deps.db, state)
  return state
}
