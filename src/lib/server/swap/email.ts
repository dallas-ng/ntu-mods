import { SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"
import { renderEmail, type EmailLine } from "@/lib/server/email/layout"
import { sgtDayTime, swapLabel } from "@/components/swap/utils"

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
      contact: { email: string; name: string | null }
      /** Null when links cannot be signed: they then go to the page. */
      token: string | null
    }
  | { kind: "vacancy_open"; code: string; index: string; vacancies: number }

const PAGE_URL = `https://ntumods.com${SWAP_PATH}`
const MINE_URL = `${PAGE_URL}?tab=mine`
const FOOTER = [
  "Never share your STARS password. NTUMods is not affiliated with NTU.",
  "To stop these emails, cancel your requests or delete your account in My swaps."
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

type Templates = {
  [K in DigestItem["kind"]]: {
    subject: (item: Extract<DigestItem, { kind: K }>) => string
    blocks: (item: Extract<DigestItem, { kind: K }>) => EmailLine[][]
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
    blocks: (item) => [
      ["You both accepted this swap.", ...swapLines(item)],
      [
        `Your match: ${item.contact.name ? `${item.contact.name}, ` : ""}${item.contact.email}`,
        "Email them to agree a time, then swap in STARS together. Your index does not change until you do."
      ],
      [
        "Afterwards, tell us how it went:",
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
          "you both get another 48 hours."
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
        "From tomorrow, you need to answer before you can post a request or get another match.",
        {
          label: "If neither of you answers within 48 hours",
          result:
            "we assume you swapped and close both requests. If you did not, you can reopen yours in My swaps within 7 days, while add/drop is open."
        }
      ]
    ]
  },
  match_proposed: {
    subject: ({ give, get }) =>
      `Accept or decline your match: ${swapLabel(give, get)}`,
    blocks: (item) => [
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
            ? "you get each other's email straight away and swap in STARS together."
            : "once they accept too, you get each other's email and swap in STARS together. If they do not, your request opens again by itself."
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
    blocks: (item) => [
      [
        `${item.code} index ${item.index} has ${item.vacancies} ${item.vacancies === 1 ? "vacancy" : "vacancies"}. It is one you want, so you can change to it in STARS now, no swap needed. We cannot hold it for you, so it may go quickly.`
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
    blocks: (item: DigestItem) => EmailLine[][]
  }

/** Everything due for one student, as one email. */
export function renderDigest(items: DigestItem[]) {
  const sorted = [...items].sort(
    (a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)
  )
  return renderEmail(template(sorted[0]).subject(sorted[0]), [
    ...sorted.flatMap((item) => template(item).blocks(item)),
    [{ label: "Open Index Marketplace", url: PAGE_URL }],
    FOOTER
  ])
}
