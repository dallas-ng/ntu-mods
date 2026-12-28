import { env } from "cloudflare:workers"

import { PIPELINES, type Pipeline } from "@/lib/pipelines"
import { sendEmail } from "@/lib/server/email"
import type { Starts } from "@/lib/server/pipelines/start"
import {
  isOn,
  readSwitches,
  recentEvents,
  type PipelineEvent,
  type Switches
} from "@/lib/server/pipelines/switches"
import {
  readWatchdogState,
  saveWatchdogState,
  type Health,
  type WaitingData,
  type WatchdogState
} from "@/lib/server/pipelines/watchdog"

/** The setting that stops alert emails from being sent, if any. */
function missingEmailSetting(): string | null {
  if (!env.RESEND_KEY) return "RESEND_KEY is not set."
  if (!env.ALERT_EMAIL) return "ALERT_EMAIL is not set."
  return null
}

export async function sendAlert(subject: string, text: string): Promise<void> {
  const missing = missingEmailSetting()
  if (missing) throw new Error(missing)
  await sendEmail(env.RESEND_KEY ?? "", {
    from: "feedback@ntumods.com",
    to: env.ALERT_EMAIL ?? "",
    subject,
    text
  })
}

/** Sends a test alert and records whether it worked. True when it was sent. */
export async function sendTestAlert(db: D1Database): Promise<boolean> {
  let emailError: string | null = null
  try {
    await sendAlert(
      "NTUMods test alert",
      "This is a test from https://ntumods.com/cmd. Pipeline alerts will reach you here."
    )
  } catch (error) {
    emailError = error instanceof Error ? error.message : String(error)
  }
  const state = await readWatchdogState(db)
  if (state) await saveWatchdogState(db, { ...state, emailError })
  return emailError === null
}

export interface PipelineStatus {
  /** Null until the watchdog has run once. */
  state: WatchdogState | null
  switches: Switches
  /** Why alert emails do not go out, or null when they do. */
  emailError: string | null
}

/** The same for /cmd, which shows an error instead of failing. */
export async function loadPipelineStatus(): Promise<
  PipelineStatus & {
    /** What was last done on /cmd, newest first. */
    events: PipelineEvent[]
    /** Whether "Run now" can start a workflow. */
    canRun: boolean
    error: string | null
  }
> {
  const none = {
    state: null,
    switches: new Map(),
    events: [],
    canRun: Boolean(env.GITHUB_RUN_TOKEN),
    emailError: missingEmailSetting()
  }
  if (!env.DB) return { ...none, error: "D1 binding missing" }
  try {
    const [status, events] = await Promise.all([
      getPipelineStatus(env.DB),
      recentEvents(env.DB, 10)
    ])
    return { ...none, ...status, events, error: null }
  } catch (error) {
    return { ...none, error: String(error) }
  }
}

export async function getPipelineStatus(
  db: D1Database
): Promise<PipelineStatus> {
  const [state, switches] = await Promise.all([
    readWatchdogState(db),
    readSwitches(db)
  ])
  return {
    state,
    switches,
    emailError: missingEmailSetting() ?? state?.emailError ?? null
  }
}

/** When the site itself started each pipeline, for /cmd's lists of runs. */
export async function readSiteStarts(): Promise<Starts["bySite"]> {
  const state = env.DB ? await readWatchdogState(env.DB) : null
  return state?.starts.bySite ?? {}
}

export interface PipelineRow extends Omit<Health, "id"> {
  pipeline: Pipeline
  on: boolean
  /** When its data last changed, where that is known. */
  dataAt: number | null
  pull?: WaitingData
}

/** Every pipeline with its switch and what the watchdog last said about it. */
export const pipelineRows = ({
  state,
  switches
}: Pick<PipelineStatus, "state" | "switches">): PipelineRow[] =>
  PIPELINES.map((pipeline) => {
    const on = isOn(pipeline, switches)
    const health = state?.health.find((h) => h.id === pipeline.id)
    const switchedAt = switches.get(pipeline.id)?.at ?? 0
    const row = {
      pipeline,
      on,
      dataAt:
        pipeline.id === "vacancies"
          ? (health?.lastOkAt ?? null)
          : state?.data?.changed[pipeline.id] || null,
      pull: state?.pulls?.find((pull) => pull.pipeline === pipeline.id)
    }
    // The watchdog has not looked since it was added or switched.
    if (!state || !health || state.at < switchedAt)
      return {
        ...row,
        state: on ? "waiting" : "off",
        lastOkAt: health?.lastOkAt ?? null,
        detail: "Not checked yet."
      }
    const { id: _, ...rest } = health
    return { ...row, ...rest }
  })
