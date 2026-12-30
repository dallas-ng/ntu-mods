/**
 * Every email the site sends goes through here. A new sort of email is an entry
 * in SENDERS and its own `renderEmail` call (layout.ts); a new provider is an
 * entry in TRANSPORTS. Queues, caps and consent belong to the feature.
 */

export interface EmailContent {
  subject: string
  text: string
  /** Left out, it is a plain text email. */
  html?: string
}

export type EmailMessage = EmailContent & { to: string }
export type SendEmail = (message: EmailMessage) => Promise<void>

interface Address {
  email: string
  name?: string
}
type Transport = (message: EmailMessage & { from: Address }) => Promise<unknown>

/** The provider said no. `message` can quote an address: log `code` instead. */
export class EmailError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = "EmailError"
  }
}

/** What went wrong, safe to log. */
export const emailErrorCode = (error: unknown) => {
  const { code, name } = (error ?? {}) as { code?: string; name?: string }
  return code ?? name ?? "unknown"
}

/** Each gives null when its key or binding is missing. */
const TRANSPORTS = {
  cloudflare: ({ EMAIL }: WorkerEnv): Transport | null =>
    EMAIL ? (message) => EMAIL.send(message) : null,
  resend: ({ RESEND_KEY }: WorkerEnv): Transport | null =>
    RESEND_KEY
      ? async ({ from, ...message }) => {
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${RESEND_KEY}`
            },
            body: JSON.stringify({
              ...message,
              from: from.name ? `${from.name} <${from.email}>` : from.email
            }),
            signal: AbortSignal.timeout(15_000)
          })
          if (!res.ok) {
            const code = `Resend ${res.status}`
            const detail = (await res.text()).slice(0, 500)
            throw new EmailError(code, `${code}: ${detail}`)
          }
        }
      : null
}

const SENDERS = {
  feedback: { from: { email: "feedback@ntumods.com" }, via: "resend" },
  swap: {
    from: { email: "swap@ntumods.com", name: "NTUMods" },
    via: "cloudflare"
  }
} satisfies Record<string, { from: Address; via: keyof typeof TRANSPORTS }>

type EmailSender = keyof typeof SENDERS

/**
 * Null when not set up. Dev never sends through Cloudflare: the binding is
 * simulated, and logs the subject and a file holding the text. With no
 * transport at all, dev prints the email in the server log.
 */
export function getSender(
  env: WorkerEnv,
  sender: EmailSender
): SendEmail | null {
  const { from, via } = SENDERS[sender]
  const transport = TRANSPORTS[via](env)
  if (transport)
    return async (message) => {
      await transport({ ...message, from })
    }
  if (import.meta.env.DEV)
    return async ({ to, subject, text }) => {
      console.log(`[${sender} email] to ${to}: ${subject}\n${text}`)
    }
  return null
}
