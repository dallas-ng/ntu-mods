import { env } from "cloudflare:workers"

import { sendEmail } from "@/lib/server/email"
import {
  readWatchdogState,
  saveWatchdogState,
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
  /** Why alert emails do not go out, or null when they do. */
  emailError: string | null
}

/** The same for /cmd, which shows an error instead of failing. */
export async function loadPipelineStatus(): Promise<
  PipelineStatus & { error: string | null }
> {
  const none = { state: null, emailError: missingEmailSetting() }
  if (!env.DB) return { ...none, error: "D1 binding missing" }
  try {
    return { ...(await getPipelineStatus(env.DB)), error: null }
  } catch (error) {
    return { ...none, error: String(error) }
  }
}

export async function getPipelineStatus(
  db: D1Database
): Promise<PipelineStatus> {
  const state = await readWatchdogState(db)
  return {
    state,
    emailError: missingEmailSetting() ?? state?.emailError ?? null
  }
}
