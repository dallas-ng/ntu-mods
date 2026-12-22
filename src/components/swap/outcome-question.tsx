"use client"

import type { IndexRef, MyMatch, OutcomeAction } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { controlOnCard } from "@/components/ui/card"
import { SectionHeading } from "@/components/header"

import { MatchContact } from "./match-contact"

const THREE: [OutcomeAction, string][] = [
  ["completed", "Yes, we swapped"],
  ["waiting", "Still arranging"],
  ["failed", "It fell through"]
]

/** "Did you swap?" for one match. One tap answers it. */
const OutcomeQuestion = ({
  give,
  get,
  contact,
  options = THREE,
  primary = "completed",
  heading = true,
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
  busy: boolean
  onAnswer: (action: OutcomeAction) => void
}) => (
  <div className="space-y-3">
    {heading && <SectionHeading as="h3">Did you swap?</SectionHeading>}
    <p className="text-sm font-medium">
      {give.code} {give.index} for {get.code} {get.index}
    </p>
    {contact && <MatchContact contact={contact} give={give} get={get} />}
    <div className="flex flex-wrap gap-2">
      {options.map(([action, label]) => (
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
