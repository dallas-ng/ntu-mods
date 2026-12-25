import { env } from "cloudflare:workers"

const OWNER = "Dallas-Ng"
const API = `https://api.github.com/repos/${OWNER}/ntu-mods`

export interface WorkflowRun {
  id: number
  html_url: string
  event: string
  status: string
  conclusion: string | null
  run_started_at: string
  updated_at: string
}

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

/** Reads the repository's API. Anonymous without GITHUB_READ_TOKEN. */
export const githubGet: GithubGet = async <T>(path: string): Promise<T> => {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "pipeline-status"
  }
  if (env.GITHUB_READ_TOKEN)
    headers.Authorization = `Bearer ${env.GITHUB_READ_TOKEN}`
  const res = await fetch(`${API}${path}`, {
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
  return (await res.json()) as T
}

export const failedSteps = (jobs: Jobs | undefined): WorkflowStep[] =>
  (jobs?.jobs ?? [])
    .flatMap((job) => job.steps ?? [])
    .filter((step) => step.conclusion === "failure")
