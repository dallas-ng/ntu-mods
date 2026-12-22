"use client"

import { useEffect, useState } from "react"

import { answerByLink } from "@/hooks/use-swap-me"
import { SWAP_PATH, SWAP_TIMING } from "@/lib/swap/config"
import type { OutcomeAction, SwapAnswer } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { TextLink } from "@/components/ui/text-link"

import { FieldError } from "./form-parts"
import OutcomeQuestion from "./outcome-question"
import { swapLabel } from "./utils"

/** Where the page's head script puts the fragment; see answer.astro. */
const STORE = "swap-answer"

const LINKS: Record<string, OutcomeAction> = {
  yes: "completed",
  waiting: "waiting",
  no: "failed",
  noreply: "no_reply",
  undo: "undo"
}

const RESULTS: Record<OutcomeAction, string> = {
  completed: "Thanks. We closed both requests.",
  waiting: `OK. You both have at least ${SWAP_TIMING.askAfterHours + SWAP_TIMING.answerHours} more hours.`,
  failed: "Both requests are open again. We will look for someone else.",
  no_reply:
    "Your request is open again. We will look for someone else, and they have to accept their next match themselves.",
  undo: "Your request is open again."
}

const ASSUMED: [OutcomeAction, string][] = [
  ["completed", "Yes, we swapped"],
  ["undo", "No, it did not happen"]
]

function readLink() {
  let value = (window as unknown as { __swapAnswer?: string }).__swapAnswer
  try {
    value ??= sessionStorage.getItem(STORE) ?? undefined
  } catch {
    // Blocked storage: the window value is all there is.
  }
  const dot = value?.indexOf(".") ?? -1
  if (!value || dot < 0) return null
  return { wanted: LINKS[value.slice(0, dot)], token: value.slice(dot + 1) }
}

const Question = ({
  answer,
  wanted,
  busy,
  onAnswer
}: {
  answer: SwapAnswer
  wanted: OutcomeAction | undefined
  busy: boolean
  onAnswer: (action: OutcomeAction) => void
}) => {
  const { give, get, status, assumed, canUndo } = answer
  const question = { give, get, busy, onAnswer, heading: false }
  if (status === "accepted")
    return (
      <OutcomeQuestion
        {...question}
        primary={wanted === "undo" ? "failed" : wanted}
      />
    )
  // Closed on silence: they can still say either way.
  if (status === "completed" && assumed)
    return (
      <OutcomeQuestion
        {...question}
        options={canUndo ? ASSUMED : ASSUMED.slice(0, 1)}
        primary={
          wanted && wanted !== "completed" && wanted !== "waiting"
            ? "undo"
            : "completed"
        }
      />
    )
  return (
    <div className="space-y-3 text-sm">
      <p className="font-medium">{swapLabel(give, get)}</p>
      <p>
        {status === "completed"
          ? "This swap is marked as done."
          : "This match is closed. There is nothing to answer."}
      </p>
      {canUndo && (
        <Button
          variant={wanted === "undo" ? "default" : "outline"}
          disabled={busy}
          onClick={() => onAnswer("undo")}>
          No, it did not happen
        </Button>
      )}
    </div>
  )
}

/** The page an emailed link opens. Nothing changes until a button is pressed. */
const Answer = () => {
  const [link, setLink] = useState<ReturnType<typeof readLink>>(null)
  const [answer, setAnswer] = useState<SwapAnswer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const found = readLink()
    if (!found) {
      setError("This link is not valid.")
      return
    }
    setLink(found)
    void answerByLink(found.token).then((reply) => {
      setAnswer(reply.data)
      setError(reply.error)
    })
  }, [])

  const send = async (action: OutcomeAction) => {
    if (!link) return
    setBusy(true)
    setError(null)
    const reply = await answerByLink(link.token, action)
    setBusy(false)
    if (reply.error === null) {
      setResult(RESULTS[action])
      return
    }
    setError(reply.error)
    // It may have moved on: show what is true now.
    const current = await answerByLink(link.token)
    if (current.data) setAnswer(current.data)
  }

  if (!answer && !error) return <Skeleton className="h-32 w-full rounded-2xl" />

  return (
    <div className={cn(cardVariants(), "space-y-3 p-5")}>
      {result ? (
        <p role="status" className="text-sm">
          {result}
        </p>
      ) : (
        answer && (
          <Question
            answer={answer}
            wanted={link?.wanted}
            busy={busy}
            onAnswer={(action) => void send(action)}
          />
        )
      )}
      <FieldError error={error} />
      <p className="text-sm">
        <TextLink href={`${SWAP_PATH}?tab=mine`}>Go to My swaps</TextLink>
      </p>
    </div>
  )
}

export default Answer
