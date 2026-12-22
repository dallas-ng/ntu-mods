import { SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"
import { renderEmail, type EmailLine } from "@/lib/server/email/layout"
import { sgtDayTime } from "@/components/swap/utils"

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
const FOOTER = [
  "NTUMods is not affiliated with NTU. Never share your STARS password with anyone.",
  "To stop these emails, cancel your request or delete your account on the Index Marketplace page."
]

export const renderCode = (code: string) =>
  renderEmail(`${code} is your NTUMods Index Marketplace code`, [
    [`Your sign-in code is ${code}. It works for 10 minutes.`],
    ["If you did not ask for it, you can ignore this email."],
    FOOTER
  ])

const ref = ({ code, index }: IndexRef) => `${code} index ${index}`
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
    subject: string
    blocks: (item: Extract<DigestItem, { kind: K }>) => EmailLine[][]
  }
}

/**
 * Most important first: that sets the order in an email and its subject. Every
 * choice says what it does, and so does making none.
 */
const TEMPLATES: Templates = {
  match_accepted: {
    subject: "Your index swap is confirmed by both sides",
    blocks: (item) => [
      [
        "You have both accepted this swap.",
        ...swapLines(item),
        `Your match: ${item.contact.name ? `${item.contact.name}, ` : ""}${item.contact.email}`
      ],
      [
        "Nothing has changed in STARS yet. Agree a time with them and do the swap there."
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
  },
  match_proposed: {
    subject: "A swap match is waiting for your answer",
    blocks: (item) => [
      [
        `We found a swap for you.${item.theyAccepted ? " The other student has already accepted." : ""}`,
        ...swapLines(item)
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
  },
  vacancy_open: {
    subject: "An index you want has a vacancy",
    blocks: (item) => [
      [
        `${item.code} index ${item.index} has ${item.vacancies} ${item.vacancies === 1 ? "vacancy" : "vacancies"}. You can change to it in STARS now, without a swap. We do not hold it for you, and places go quickly.`
      ],
      [
        {
          label: "If you get it",
          url: `${PAGE_URL}?tab=mine`,
          result:
            "cancel your swap request, so nobody is matched with an index you no longer have."
        },
        {
          label: "If you do not",
          result:
            "you need do nothing. Your request stays open and we keep looking for a swap."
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
    subject: string
    blocks: (item: DigestItem) => EmailLine[][]
  }

/** Everything due for one student, as one email. */
export function renderDigest(items: DigestItem[]) {
  const sorted = [...items].sort(
    (a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)
  )
  return renderEmail(template(sorted[0]).subject, [
    ...sorted.flatMap((item) => template(item).blocks(item)),
    [{ url: PAGE_URL }],
    FOOTER
  ])
}
