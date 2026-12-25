import { env } from "cloudflare:workers"

import { sendTestAlert } from "@/lib/server/pipelines/status"

/** What /cmd says after a button was used, by the code in its URL. */
export const NOTICES: Record<string, { text: string; failed?: boolean }> = {
  "test-email-sent": { text: "Test email sent. Check your inbox." },
  "test-email-failed": {
    text: "The test email was not sent. The reason is under Alerts.",
    failed: true
  },
  "action-failed": {
    text: "That did not work, and nothing was changed.",
    failed: true
  }
}

/** Runs a signed-in /cmd button and returns the notice to show. */
export async function runAdminAction(
  intent: string
): Promise<keyof typeof NOTICES> {
  const db = env.DB
  if (!db) return "action-failed"
  try {
    if (intent === "test-email")
      return (await sendTestAlert(db)) ? "test-email-sent" : "test-email-failed"
  } catch (error) {
    console.error("[cmd]", intent, error)
  }
  return "action-failed"
}
