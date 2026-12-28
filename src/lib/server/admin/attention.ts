import type { PipelineStatus } from "@/lib/server/pipelines/status"

/** The checks run from 8:30am to 10pm, so a night is not a missed check. */
const LATE_MS = 12 * 3_600_000

export interface Attention {
  name: string
  text: string
  /** Something is broken, rather than waiting for an answer or a setting. */
  broken: boolean
  since?: number
  url?: string
  action?: string
}

/** Everything on /cmd that needs the maintainer, worst first. */
export function attention(
  {
    state,
    emailError,
    canRun
  }: Pick<PipelineStatus, "state" | "emailError"> & { canRun: boolean },
  now: number
): Attention[] {
  const problems = (state?.problems ?? []).map((problem): Attention => {
    const waiting = problem.key.endsWith(":pr")
    return {
      name: problem.name,
      text: problem.text,
      broken: !waiting,
      since: problem.since,
      url: problem.url,
      action: waiting ? "Review" : "View run"
    }
  })
  const listed = new Set(problems.map((problem) => problem.url))
  const items: Attention[] = [
    ...problems,
    ...(state?.pulls ?? [])
      .filter((pull) => !listed.has(pull.url))
      .map((pull) => ({
        name: "New data",
        text: `Ready to merge: ${pull.title}`,
        broken: false,
        since: pull.since,
        url: pull.url,
        action: "Review"
      }))
  ]
  if (state && now - state.at > LATE_MS)
    items.push({
      name: "Pipeline checks",
      text: "The half-hourly check has stopped, so what is shown here is old.",
      broken: true,
      since: state.at
    })
  if (emailError)
    items.push({
      name: "Alert emails",
      text: `Not sending. ${emailError}`,
      broken: false
    })
  if (!canRun)
    items.push({
      name: "Starting pipelines",
      text: "GITHUB_RUN_TOKEN is not set, so Run now does not work and the refreshes start hours late.",
      broken: false
    })
  return items.sort((a, b) => Number(b.broken) - Number(a.broken))
}
