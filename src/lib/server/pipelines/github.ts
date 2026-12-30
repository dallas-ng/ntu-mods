import { env } from "cloudflare:workers"

const OWNER = "Dallas-Ng"
const API = `https://api.github.com/repos/${OWNER}/ntu-mods`

export interface WorkflowRun {
  id: number
  html_url: string
  /** ".github/workflows/courses.yml" */
  path: string
  event: string
  status: string
  conclusion: string | null
  run_started_at: string
  updated_at: string
}

export interface Runs {
  workflow_runs?: WorkflowRun[]
}

/** 0 when there is no run. */
export const startedAt = (run: WorkflowRun | undefined) =>
  run ? Date.parse(run.run_started_at) : 0

export interface WorkflowStep {
  name?: string
  conclusion?: string | null
}

export interface Jobs {
  jobs?: { steps?: WorkflowStep[] }[]
}

export interface PullRequest {
  number: number
  html_url: string
  title: string
  created_at: string
  updated_at: string
  body: string | null
  /** "owner:branch", so a fork's branch of the same name does not match. */
  head: { label: string }
}

export const headLabel = (branch: string) => `${OWNER}:${branch}`

export type GithubGet = <T>(path: string) => Promise<T>

async function callGithub(
  path: string,
  token: string | undefined,
  init?: RequestInit
): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "pipeline-status"
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(4000)
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: unknown }
    const detail =
      typeof body.message === "string" && body.message
        ? body.message
        : res.statusText
    throw new Error(`GitHub ${res.status}${detail ? `: ${detail}` : ""}`)
  }
  return res
}

/** Reads the repository's API. Anonymous without GITHUB_READ_TOKEN. */
export const githubGet: GithubGet = async <T>(path: string): Promise<T> =>
  (await (await callGithub(path, env.GITHUB_READ_TOKEN)).json()) as T

/** Starts a workflow on main. Its own token, so reading never needs write. */
export async function startWorkflow(workflow: string): Promise<void> {
  if (!env.GITHUB_RUN_TOKEN) throw new Error("GITHUB_RUN_TOKEN is not set.")
  await callGithub(
    `/actions/workflows/${workflow}/dispatches`,
    env.GITHUB_RUN_TOKEN,
    { method: "POST", body: JSON.stringify({ ref: "main" }) }
  )
}

/** "courses.yml", as pipelines/registry.json names it. */
export const workflowOf = (run: WorkflowRun) => run.path.split("/").pop() ?? ""

export const stepsOf = (jobs: Jobs | undefined): WorkflowStep[] =>
  (jobs?.jobs ?? []).flatMap((job) => job.steps ?? [])

export const failedSteps = (jobs: Jobs | undefined): WorkflowStep[] =>
  stepsOf(jobs).filter((step) => step.conclusion === "failure")

const GATE_STEP = "Check that this pipeline is on"

/** Whether a failed run got far enough to read its source or change anything. */
export const didWork = (jobs: Jobs | undefined): boolean =>
  stepsOf(jobs).some(
    ({ name = "", conclusion }) =>
      (name === GATE_STEP && conclusion === "success") ||
      (/^(Scrape failed|Open or update pull request)/.test(name) &&
        conclusion === "failure")
  )

/**
 * Whether this run did nothing, because the pipeline was switched off or had
 * already run: it either passed with the marker step, or stopped at the gate.
 */
export const didNothing = (jobs: Jobs | undefined): boolean =>
  stepsOf(jobs).some(
    ({ name, conclusion }) =>
      (name === "Nothing ran: off, or already done" &&
        conclusion === "success") ||
      (name === GATE_STEP && conclusion === "failure")
  )
