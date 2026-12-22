"use client"

import type { IndexRef, MyMatch, OutcomeAction } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { controlOnCard } from "@/components/ui/card"
import { SectionHeading } from "@/components/header"

import { Deadline } from "./deadline"
import { MatchContact } from "./match-contact"
import { swapLabel } from "./utils"

const OUTCOMES: [OutcomeAction, string][] = [
  ["no_reply", "They never replied"],
  ["failed", "It fell through"],
  ["waiting", "Still arranging"],
  ["completed", "Yes, we swapped"]
]

/** The preferred answer sits at the right end, as in a dialog footer. */
const primaryLast = (
  options: [OutcomeAction, string][],
  primary: OutcomeAction
) => [
  ...options.filter(([action]) => action !== primary),
  ...options.filter(([action]) => action === primary)
]

/** "Did you swap?" for one match. One tap answers it. */
const OutcomeQuestion = ({
  give,
  get,
  contact,
  options = OUTCOMES,
  primary = "completed",
  heading = true,
  deadline,
  busy,
  onAnswer
}: {
  give: IndexRef
  get: IndexRef
  contact?: MyMatch["contact"]
  options?: [OutcomeAction, string][]
  /** The preferred answer: the one button that is not outlined. */
  primary?: OutcomeAction
  /** Off where the page title already asks. */
  heading?: boolean
  /** When the answer is due, shown beside the question. */
  deadline?: number
  busy: boolean
  onAnswer: (action: OutcomeAction) => void
}) => (
  <div className="space-y-3">
    <div className="flex flex-col justify-between gap-3 sm:flex-row">
      <div className="space-y-1">
        {heading && <SectionHeading as="h3">Did you swap?</SectionHeading>}
        <p className="text-sm font-medium">{swapLabel(give, get)}</p>
      </div>
      {deadline !== undefined && <Deadline at={deadline} label="Answer by" />}
    </div>
    {contact && <MatchContact contact={contact} give={give} get={get} />}
    {options === OUTCOMES && (
      <p className="text-muted-foreground text-sm">
        If you swapped, both requests come off the board. If not, both go back
        and we look for someone else. If neither of you answers, we take it that
        you swapped.
      </p>
    )}
    <div className="flex flex-wrap justify-end gap-2">
      {primaryLast(options, primary).map(([action, label]) => (
        <Button
          key={action}
          variant={action === primary ? "default" : "outline"}
          className={action === primary ? undefined : controlOnCard}
          disabled={busy}
          onClick={() => onAnswer(action)}>
          {label}
        </Button>
      ))}
    </div>
  </div>
)

export default OutcomeQuestion
