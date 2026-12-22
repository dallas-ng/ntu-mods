import { SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"

export interface EmailContent {
  subject: string
  text: string
  html: string
}

export type SendEmail = (
  message: EmailContent & { to: string }
) => Promise<void>

export type DigestItem =
  | {
      kind:
        "match_proposed" | "match_expired" | "request_paused" | "match_closed"
      give: IndexRef
      get: IndexRef
    }
  | {
      kind: "match_accepted"
      give: IndexRef
      get: IndexRef
      contact: { email: string; name: string | null }
    }
  | { kind: "vacancy_open"; code: string; index: string; vacancies: number }

const URL = `https://ntumods.com${SWAP_PATH}`
const FROM = { email: "swap@ntumods.com", name: "NTUMods" }
const FOOTER = [
  "NTUMods is not affiliated with NTU. Never share your STARS password with anyone.",
  "To stop these emails, delete your account or remove your watch on the index swap page."
]

/** Cloudflare Email Service, a console logger in dev, or null when neither. */
export function getSender(env: WorkerEnv): SendEmail | null {
  const binding = env.SWAP_EMAIL
  if (binding)
    return async (message) => {
      await binding.send({ ...message, from: FROM })
    }
  if (import.meta.env.DEV)
    return async ({ to, subject, text }) => {
      console.log(`[swap email] to ${to}: ${subject}\n${text}`)
    }
  return null
}

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[c]!
  )

/** A block is one or more lines that belong together. */
function content(
  subject: string,
  blocks: string[][],
  link = true
): EmailContent {
  const all = [...blocks, ...(link ? [[URL]] : []), FOOTER]
  const line = (value: string) =>
    value === URL ? `<a href="${URL}">${URL}</a>` : escape(value)
  return {
    subject,
    text: all.map((block) => block.join("\n")).join("\n\n"),
    html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.5;color:#111">${all
      .map(
        (block) =>
          `<p style="margin:0 0 16px">${block.map(line).join("<br>")}</p>`
      )
      .join("")}</div>`
  }
}

export const renderCode = (code: string) =>
  content(
    `${code} is your NTUMods index swap code`,
    [
      [`Your sign-in code is ${code}. It works for 10 minutes.`],
      ["If you did not ask for it, you can ignore this email."]
    ],
    false
  )

const ref = ({ code, index }: IndexRef) => `${code} index ${index}`
const swapLines = (item: { give: IndexRef; get: IndexRef }) => [
  `You give: ${ref(item.give)}`,
  `You get: ${ref(item.get)}`
]
const crossModule = (item: { give: IndexRef; get: IndexRef }) =>
  item.give.code === item.get.code
    ? []
    : [
        "These are different modules, so STARS cannot swap them for you: you would each drop your index and add the other, and someone else could take the place in between."
      ]

function block(item: DigestItem): string[] {
  switch (item.kind) {
    case "match_proposed":
      return [
        "We found a swap for you. Accept or decline it on the page by the time shown there, at most 24 hours from now.",
        ...swapLines(item),
        ...crossModule(item)
      ]
    case "match_accepted":
      return [
        "You have both accepted this swap.",
        ...swapLines(item),
        `Your match: ${item.contact.name ? `${item.contact.name}, ` : ""}${item.contact.email}`,
        "Next: agree a time with them, do the swap in STARS, then mark it done on the page.",
        ...crossModule(item)
      ]
    case "match_expired":
      return [
        "A match ran out of time. Your request is open again.",
        ...swapLines(item)
      ]
    case "request_paused":
      return [
        "You did not answer a match in time, so your request is paused. Reopen it on the page to be matched again.",
        ...swapLines(item)
      ]
    case "match_closed":
      return [
        "The other student is no longer swapping with you. Your request is open again.",
        ...swapLines(item)
      ]
    case "vacancy_open":
      return [
        `${item.code} index ${item.index} has ${item.vacancies} ${item.vacancies === 1 ? "vacancy" : "vacancies"}. Places go quickly, so check STARS.`
      ]
  }
}

/** Most important first: it sets the order and the subject. */
const ORDER: [DigestItem["kind"], string][] = [
  ["match_accepted", "Your index swap is confirmed by both sides"],
  ["match_proposed", "A swap match is waiting for your answer"],
  ["vacancy_open", "An index you watch has a vacancy"],
  ["request_paused", "Your swap request is paused"],
  ["match_closed", "A swap match was closed"],
  ["match_expired", "A swap match ran out of time"]
]

export function renderDigest(items: DigestItem[]): EmailContent {
  const rank = (item: DigestItem) =>
    ORDER.findIndex(([kind]) => kind === item.kind)
  const sorted = [...items].sort((a, b) => rank(a) - rank(b))
  return content(ORDER[rank(sorted[0])][1], sorted.map(block))
}
