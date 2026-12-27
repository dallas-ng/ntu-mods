import { env } from "cloudflare:workers"

import { PIPELINES } from "@/lib/pipelines"
import { startWorkflow } from "@/lib/server/pipelines/github"
import { sendTestAlert } from "@/lib/server/pipelines/status"
import {
  hasSwitch,
  isOn,
  readSwitches,
  recordEvent
} from "@/lib/server/pipelines/switches"
import { parseSemesterCode, semToCode } from "@/lib/semester-terms"

/** What /cmd says after a button was used, by the code in its URL. */
export const NOTICES: Record<string, { text: string; failed?: boolean }> = {
  "test-email-sent": { text: "Test email sent. Check your inbox." },
  "test-email-failed": {
    text: "The test email was not sent. The reason is on the Overview.",
    failed: true
  },
  "switched-on": {
    text: "Switched on. It starts again at its next run, or when you press Run now."
  },
  "switched-off": {
    text: "Switched off. A run already in progress still finishes. The next check confirms that it stopped."
  },
  "run-started": {
    text: "Started. It shows up on GitHub within a minute."
  },
  "action-failed": {
    text: "That did not work, and nothing was changed.",
    failed: true
  }
}

/** Runs a signed-in /cmd button and returns the notice to show. */
export async function runAdminAction(
  intent: string,
  form: FormData
): Promise<keyof typeof NOTICES> {
  const db = env.DB
  if (!db) return "action-failed"
  try {
    if (intent === "test-email")
      return (await sendTestAlert(db)) ? "test-email-sent" : "test-email-failed"

    const pipeline = PIPELINES.find((p) => p.id === form.get("pipeline"))
    if (!pipeline || !hasSwitch(pipeline)) return "action-failed"
    const on = isOn(pipeline, await readSwitches(db))
    const event = { at: Date.now(), pipeline: pipeline.id, detail: null }

    if (intent === "switch-on" || intent === "switch-off") {
      const action = intent === "switch-on" ? "on" : "off"
      if (on !== (action === "on")) await recordEvent(db, { ...event, action })
      return `switched-${action}`
    }

    if ((intent === "run" || intent === "publish") && pipeline.workflow && on) {
      const semester = String(form.get("semester") ?? "")
      const inputs: Record<string, string> = {}
      if (intent === "publish") {
        if (pipeline.id !== "publish" || !parseSemesterCode(semester))
          return "action-failed"
        inputs.semester = semToCode(semester)
      }
      await startWorkflow(pipeline.workflow, inputs)
      // It has started, so a failure to log it must not say that nothing did.
      await recordEvent(db, {
        ...event,
        action: intent,
        detail: inputs.semester ?? null
      }).catch((error) => console.error("[cmd] not logged", intent, error))
      return "run-started"
    }
  } catch (error) {
    console.error("[cmd]", intent, error)
  }
  return "action-failed"
}
