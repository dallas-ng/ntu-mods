import { sgtDay, sgtDayTime } from "@/lib/singapore-time"
import { swapLabel } from "@/lib/swap/share"
import { SWAP_PATH, SWAP_TIMING } from "@/lib/swap/config"
import type { IndexRef, MatchContact } from "@/lib/swap/types"
import { renderEmail, type EmailLine } from "@/lib/server/email/layout"

/** What index swap emails say. Sending is lib/server/email, queueing outbox.ts. */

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
      contact: MatchContact
      /** They connected Telegram, so the match has that and not their email. */
      emailHidden: boolean
      /** Null when links cannot be signed: they then go to the page. */
      token: string | null
      /** When we ask how it went. Null once we have. */
      askAt: number | null
      /** When no answer counts as a yes. */
      answerBy: number
    }
  | { kind: "vacancy_open"; code: string; index: string; vacancies: number }

type VacancyItem = Extract<DigestItem, { kind: "vacancy_open" }>

const PAGE_URL = `https://ntumods.com${SWAP_PATH}`
const MINE_URL = `${PAGE_URL}?tab=mine`
const FOOTER = [
  "Never share your NTU password. NTUMods is not affiliated with NTU.",
  "To stop these emails, cancel your requests in My swaps."
]

export const renderCode = (code: string) =>
  renderEmail(`${code} is your NTUMods Index Marketplace code`, [
    [`Your sign-in code is ${code}. It works for 10 minutes.`],
    ["If you did not ask for this, you can ignore this email."],
    [FOOTER[0]]
  ])

const ref = ({ code, index }: IndexRef) => `${code} ${index}`
const swapLines = (item: { give: IndexRef; get: IndexRef }) => [
  `You give: ${ref(item.give)}`,
  `You get: ${ref(item.get)}`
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

/** Ends "swap" or "take it" with when they can. */
const when = (at: number | null) =>
  at === null ? "" : ` when the add/drop period starts on ${sgtDay(at)}`

type Templates = {
  [K in DigestItem["kind"]]: {
    subject: (item: Extract<DigestItem, { kind: K }>) => string
    blocks: (
      item: Extract<DigestItem, { kind: K }>,
      /** When STARS starts swapping indexes, or null if it already does. */
      starsOpensAt: number | null
    ) => EmailLine[][]
  }
}

/**
 * Most important first: that sets the order in an email and its subject. Every
 * choice says what it does, and so does making none.
 */
const TEMPLATES: Templates = {
  match_accepted: {
    subject: ({ give, get }) =>
      `Contact your match to swap ${swapLabel(give, get)}`,
    blocks: (item, starsOpensAt) => [
      ["You both accepted this swap.", ...swapLines(item)],
      [
        `Your match: ${item.contact.name ? `${item.contact.name}, ` : ""}${item.contact.telegram ? `@${item.contact.telegram} on Telegram` : item.contact.email}`,
        ...(item.contact.telegram
          ? [
              {
                label: "Message them on Telegram",
                url: `https://t.me/${item.contact.telegram}`,
                result: "agree a time to swap."
              }
            ]
          : [
              `Email them to agree a time to swap.${item.emailHidden ? " They have your Telegram username, not your email. Emailing them shows it to them." : ""}`
            ]),
        `${starsOpensAt === null ? "Then swap with each other." : `Plan your swap now, then swap when the add/drop period starts on ${sgtDay(starsOpensAt)}.`} Your index does not change until you do.`
      ],
      [
        "After you swap, or if it falls through, tell us how it went:",
        answerLink(
          "Yes, we swapped",
          "yes",
          item.token,
          "we close both requests."
        ),
        answerLink(
          "Still arranging",
          "waiting",
          item.token,
          `you both get at least ${SWAP_TIMING.askAfterHours + SWAP_TIMING.answerHours} more hours.`
        ),
        answerLink(
          "We did not swap",
          "no",
          item.token,
          "both requests open again and we look for someone else."
        ),
        answerLink(
          "They never replied",
          "noreply",
          item.token,
          "both requests open again, and they have to accept their next match themselves."
        )
      ],
      [
        `${item.askAt === null ? "You" : `From ${sgtDayTime(item.askAt)}, you`} need to answer before you can post a request or get another match.`,
        {
          label: `If neither of you answers by ${sgtDayTime(item.answerBy)}`,
          result: `we assume you swapped and close both requests. If you did not, you can reopen yours in My swaps within ${SWAP_TIMING.undoDays} days, while the add/drop period is on.`
        }
      ]
    ]
  },
  match_proposed: {
    subject: ({ give, get }) =>
      `Accept or decline your match: ${swapLabel(give, get)}`,
    blocks: (item, starsOpensAt) => [
      [
        `We found a student to swap with you.${item.theyAccepted ? " They have already accepted." : ""}`,
        ...swapLines(item)
      ],
      [
        {
          label: "Accept or decline in My swaps",
          url: MINE_URL,
          result: `answer by ${sgtDayTime(item.answerBy)}.`
        }
      ],
      [
        {
          label: "If you accept",
          result: item.theyAccepted
            ? `you get each other's contact straight away, then swap${when(starsOpensAt)}.`
            : `once they accept too, you get each other's contact, then swap${when(starsOpensAt)}. If they do not, your request opens again by itself.`
        },
        {
          label: "If you decline",
          result:
            "both requests open again, and we will not match you two on these indexes again."
        },
        {
          label: "If you do not answer in time",
          result:
            "it counts as not accepted and your request is paused. You get no matches for it until you reopen it in My swaps."
        }
      ],
      [
        "Until you answer, we do not look for other matches for this request and you cannot post a new one."
      ]
    ]
  },
  vacancy_open: {
    subject: ({ code, index }) => `${code} ${index} has a vacancy`,
    blocks: (item, starsOpensAt) => [
      [
        `${item.code} index ${item.index} has ${item.vacancies} ${item.vacancies === 1 ? "vacancy" : "vacancies"}. It is one you want, so you can take it${when(starsOpensAt) || " now"}, no swap needed. We cannot hold it for you, so it may go quickly.`
      ],
      [
        {
          label: "If you get it",
          url: MINE_URL,
          result:
            "cancel your request in My swaps, so we do not match you using an index you no longer have."
        },
        {
          label: "If you do not",
          result:
            "there is nothing to do. Your request stays open and we keep looking for a swap."
        }
      ],
      ["We email you about the same index at most once a day."]
    ]
  }
}
const ORDER = Object.keys(TEMPLATES)

// TypeScript cannot tell that a template and its item share a kind.
const template = (item: DigestItem) =>
  TEMPLATES[item.kind] as {
    subject: (item: DigestItem) => string
    blocks: (item: DigestItem, starsOpensAt: number | null) => EmailLine[][]
  }

const vacancySubject = (items: VacancyItem[]) => {
  if (items.length === 1) return TEMPLATES.vacancy_open.subject(items[0])
  const codes = new Set(items.map(({ code }) => code))
  const [code] = codes
  return codes.size === 1
    ? `${items.length} ${code} indexes you want have vacancies`
    : `${items.length} indexes you want have vacancies`
}

const vacancyBlocks = (
  items: VacancyItem[],
  starsOpensAt: number | null
): EmailLine[][] => {
  if (items.length === 1)
    return TEMPLATES.vacancy_open.blocks(items[0], starsOpensAt)
  const byCode = new Map<string, VacancyItem[]>()
  for (const item of items) {
    const list = byCode.get(item.code) ?? []
    list.push(item)
    byCode.set(item.code, list)
  }
  return [
    [
      `These indexes you want have vacancies, so you can take one${when(starsOpensAt) || " now"}, no swap needed. We cannot hold them for you, so they may go quickly.`,
      ...[...byCode].map(
        ([code, list]) =>
          `${code}: ${list
            .map(
              ({ index, vacancies }) =>
                `${index} (${vacancies} ${vacancies === 1 ? "vacancy" : "vacancies"})`
            )
            .join(", ")}`
      )
    ],
    ...TEMPLATES.vacancy_open.blocks(items[0], starsOpensAt).slice(1)
  ]
}

/** Everything due for one student, as one email. */
export function renderDigest(items: DigestItem[], starsOpensAt: number | null) {
  const sorted = [...items].sort(
    (a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)
  )
  const vacancies = sorted.filter(
    (item): item is VacancyItem => item.kind === "vacancy_open"
  )
  const others = sorted.filter((item) => item.kind !== "vacancy_open")
  const first = sorted[0]
  const subject =
    first.kind === "vacancy_open"
      ? vacancySubject(vacancies)
      : template(first).subject(first)
  return renderEmail(subject, [
    ...others.flatMap((item) => template(item).blocks(item, starsOpensAt)),
    ...(vacancies.length ? vacancyBlocks(vacancies, starsOpensAt) : []),
    [{ label: "Open Index Marketplace", url: PAGE_URL }],
    FOOTER
  ])
}
