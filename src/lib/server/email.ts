export interface Email {
  from: string
  to: string
  subject: string
  text: string
}

export class ResendError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string
  ) {
    super(`Resend ${status}: ${detail.slice(0, 500)}`)
  }
}

/** Sends a plain-text email through Resend. Throws when it is not accepted. */
export async function sendEmail(key: string, email: Email): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`
    },
    body: JSON.stringify(email),
    signal: AbortSignal.timeout(15_000)
  })
  if (!res.ok) throw new ResendError(res.status, await res.text())
}
