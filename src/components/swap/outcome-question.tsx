"use client"

import { swapLabel } from "@/lib/swap/share"
import type { IndexRef, MyMatch, OutcomeAction } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { SectionHeading } from "@/components/header"

import { Deadline } from "./deadline"
import { ON_CARD } from "./index-row"
import { MatchContact } from "./match-contact"

const OUTCOMES: [OutcomeAction, string][] = [
  ["no_reply", "They never replied"],
  ["failed", "We did not swap"],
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
  inModal = false,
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
  /** On a dialog, which is page-coloured, not on a card. */
  inModal?: boolean
  /** When the answer is due, shown beside the question. */
  deadline?: number
  busy: boolean
  onAnswer: (action: OutcomeAction) => void
}) => (
  <div className="space-y-3">
    <div
      className={cn(
        "flex flex-col justify-between gap-3",
        !inModal && "sm:flex-row"
      )}>
      <div className="space-y-1">
        {heading && (
          <SectionHeading as="h2" className="text-base tracking-normal">
            Did you swap?
          </SectionHeading>
        )}
        <p className="text-sm font-medium">{swapLabel(give, get)}</p>
      </div>
      {deadline !== undefined && (
        <Deadline at={deadline} label="Answer by" inline={inModal} />
      )}
    </div>
    {contact && (
      <MatchContact
        contact={contact}
        give={give}
        get={get}
        className={inModal ? "bg-muted" : undefined}
      />
    )}
    {options === OUTCOMES && (
      <p className="text-muted-foreground text-sm">
        If you swapped, both requests close. If not, both open again. If neither
        of you answers, we assume you swapped.
      </p>
    )}
    <div
      className={cn(
        "grid gap-2",
        options.length > 1 && "grid-cols-2",
        !inModal && "sm:flex sm:justify-end"
      )}>
      {primaryLast(options, primary).map(([action, label]) => (
        <Button
          key={action}
          variant={action === primary ? "default" : "outline"}
          size={inModal ? "default" : "sm"}
          className={action === primary || inModal ? undefined : ON_CARD}
          disabled={busy}
          onClick={() => onAnswer(action)}>
          {label}
        </Button>
      ))}
    </div>
  </div>
)

export default OutcomeQuestion
