"use client"

import { useState } from "react"

import { postRequest } from "@/hooks/use-swap-me"
import type { MyMatch } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"

import AnswerFirst from "./answer-first"
import { FieldError, useAction } from "./form-parts"
import { orList } from "./utils"

const KEY = "swap-next-dismissed"

const dismissed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]")
  } catch {
    return []
  }
}

/** After a swap: go on from the new index to a choice they ranked higher. */
const NextSwap = ({
  match,
  better,
  owed,
  matchingOpen,
  semester
}: {
  match: MyMatch
  /** The indexes ranked above the one they got, best first. */
  better: string[]
  /** The match to answer before anything new can be posted. */
  owed: MyMatch | undefined
  matchingOpen: boolean
  semester: string
}) => {
  const { busy, error, run } = useAction()
  const [hidden, setHidden] = useState(() => dismissed().includes(match.id))
  const [answering, setAnswering] = useState(false)
  if (hidden) return null

  const { code, index } = match.get
  const post = () =>
    void run(
      () =>
        postRequest(
          match.get,
          better.map((want) => ({ code, index: want })),
          matchingOpen
        ),
      "Request posted"
    )
  const dismiss = () => {
    setHidden(true)
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify([...dismissed(), match.id].slice(-20))
      )
    } catch {
      // Blocked storage: it comes back on the next visit.
    }
  }

  return (
    <section
      aria-label="Keep swapping"
      className={cn(
        cardVariants(),
        "flex flex-col justify-between gap-3 px-5 py-4 text-sm sm:flex-row sm:items-center"
      )}>
      <div className="space-y-0.5">
        <p className="font-medium">
          You now have {code} {index}. Still want {orList(better)}?
        </p>
        <p className="text-muted-foreground">
          We can look for a swap from your new index.
        </p>
        <FieldError error={error} />
      </div>
      <div className="flex shrink-0 justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          className={controlOnCard}
          disabled={busy}
          onClick={dismiss}>
          No thanks
        </Button>
        <Button
          size="sm"
          disabled={busy}
          onClick={() => (owed ? setAnswering(true) : post())}>
          Keep looking
        </Button>
      </div>
      {answering && owed && (
        <AnswerFirst
          match={owed}
          then={`we keep looking for ${orList(better)}`}
          semester={semester}
          onAnswered={() => {
            setAnswering(false)
            post()
          }}
          onClose={() => setAnswering(false)}
        />
      )}
    </section>
  )
}

export default NextSwap
