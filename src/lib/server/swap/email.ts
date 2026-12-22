import { SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"
import { sgtDayTime } from "@/components/swap/utils"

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
      kind: "match_proposed"
      give: IndexRef
      get: IndexRef
      theyAccepted: boolean
      answerBy: number
    }
  | {
      kind: "match_accepted"
      give: IndexRef
      get: IndexRef
      contact: { email: string; name: string | null }
      /** Null when links cannot be signed: they then go to the page. */
      token: string | null
    }
  | { kind: "vacancy_open"; code: string; index: string; vacancies: number }

const PAGE_URL = `https://ntumods.com${SWAP_PATH}`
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

/** A choice or a link: its label, then what happens. */
type Line = string | { label?: string; url?: string; result?: string }

const textLine = (line: Line) => {
  if (typeof line === "string") return line
  const { label, url, result } = line
  if (!label) return url ?? ""
  return `${label}: ${result}${url ? `\n${url}` : ""}`
}

const htmlLine = (line: Line) => {
  if (typeof line === "string") return escape(line)
  const { label, url, result } = line
  const name = escape(label ?? url ?? "")
  const shown = url
    ? `<a href="${escape(url)}">${name}</a>`
    : `<strong>${name}</strong>`
  return result ? `${shown}: ${escape(result)}` : shown
}

/** A block is one or more lines that belong together. */
function content(subject: string, blocks: Line[][], link = true): EmailContent {
  const all = [...blocks, ...(link ? [[{ url: PAGE_URL }]] : []), FOOTER]
  return {
    subject,
    text: all.map((block) => block.map(textLine).join("\n")).join("\n\n"),
    html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.5;color:#111">${all
      .map(
        (block) =>
          `<p style="margin:0 0 16px">${block.map(htmlLine).join("<br>")}</p>`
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

/** The answer page reads the fragment, which is never sent to a server. */
const answerLink = (
  label: string,
  answer: string,
  token: string | null,
  result: string
) => ({
  label,
  url: token ? `${PAGE_URL}/answer#${answer}.${token}` : PAGE_URL,
  result
})

/** Every choice says what it does, and so does making none. */
function blocks(item: DigestItem): Line[][] {
  switch (item.kind) {
    case "match_proposed":
      return [
        [
          `We found a swap for you.${item.theyAccepted ? " The other student has already accepted." : ""}`,
          ...swapLines(item),
          ...crossModule(item)
        ],
        [
          {
            label: "Accept or decline on the page",
            url: `${PAGE_URL}?tab=mine`,
            result: `answer by ${sgtDayTime(item.answerBy)}.`
          }
        ],
        [
          {
            label: "If you accept",
            result: item.theyAccepted
              ? "you see each other's name and email straight away, and arrange the swap yourselves."
              : "once the other student accepts too, you see each other's name and email and arrange the swap yourselves. If they do not, your request goes back on the board by itself."
          },
          {
            label: "If you decline",
            result:
              "you both go back on the board, and we will not match you two on these indexes again."
          },
          {
            label: "If you do nothing",
            result:
              "it counts as not accepted. The match is cancelled and your request is paused, so you get no matches for it until you reopen it on the page."
          }
        ],
        [
          "Until you answer, this request cannot be matched with anyone else and you cannot post a new one."
        ]
      ]
    case "match_accepted":
      return [
        [
          "You have both accepted this swap.",
          ...swapLines(item),
          `Your match: ${item.contact.name ? `${item.contact.name}, ` : ""}${item.contact.email}`
        ],
        [
          "Nothing has changed in STARS yet. Agree a time with them and do the swap there.",
          ...crossModule(item)
        ],
        [
          "Then tell us how it went:",
          answerLink(
            "We swapped",
            "yes",
            item.token,
            "both requests come off the board."
          ),
          answerLink(
            "Still arranging",
            "waiting",
            item.token,
            "you both get another 48 hours."
          ),
          answerLink(
            "It fell through",
            "no",
            item.token,
            "you both go back on the board and we look for someone else."
          ),
          answerLink(
            "They never replied",
            "noreply",
            item.token,
            "you both go back on the board, and they have to accept their next match themselves."
          )
        ],
        [
          {
            label: "If neither of you answers",
            result:
              "after 48 hours we take it that you swapped, and both requests come off the board. If that is wrong, you can put yours back on the page within 7 days, while add/drop is open."
          },
          "From tomorrow, you cannot post or be matched again until you answer."
        ]
      ]
    case "vacancy_open":
      return [
        [
          `${item.code} index ${item.index} has ${item.vacancies} ${item.vacancies === 1 ? "vacancy" : "vacancies"}. We do not hold it for you: places go quickly, so check STARS now.`,
          "This alert is now off. If you miss the place, turn it on again on the page."
        ]
      ]
  }
}

/** Most important first: it sets the order and the subject. */
const ORDER: [DigestItem["kind"], string][] = [
  ["match_accepted", "Your index swap is confirmed by both sides"],
  ["match_proposed", "A swap match is waiting for your answer"],
  ["vacancy_open", "An index you watch has a vacancy"]
]

export function renderDigest(items: DigestItem[]): EmailContent {
  const rank = (item: DigestItem) =>
    ORDER.findIndex(([kind]) => kind === item.kind)
  const sorted = [...items].sort((a, b) => rank(a) - rank(b))
  return content(ORDER[rank(sorted[0])][1], sorted.flatMap(blocks))
}
