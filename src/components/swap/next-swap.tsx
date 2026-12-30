"use client"

import { useState } from "react"

import { postRequest } from "@/hooks/use-swap-me"
import { choiceLabels, orList, wantsOf, type Choice } from "@/lib/swap/choices"
import type { MyMatch } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"

import { useAnswerFirst } from "./answer-first"
import { FieldError, useAction } from "./form-parts"
import { ON_CARD } from "./index-row"
import { useIndexTimes } from "./choice-chips"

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
  semester
}: {
  match: MyMatch
  /** The choices ranked above the one they got, best first. */
  better: Choice[]
  /** The match to answer before anything new can be posted. */
  owed: MyMatch | undefined
  semester: string
}) => {
  const { busy, error, run } = useAction()
  const [hidden, setHidden] = useState(() => dismissed().includes(match.id))
  const { code, index } = match.get
  const wanted = orList(
    choiceLabels(better, useIndexTimes(code, semester), index)
  )
  const post = () =>
    void run(
      () => postRequest(match.get, wantsOf(code, better)),
      "Request posted"
    )
  const { start, dialog } = useAnswerFirst(
    owed,
    post,
    `we keep looking for ${wanted}`,
    semester
  )
  if (hidden) return null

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
          You now have {code} {index}. Still want {wanted}?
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
          className={ON_CARD}
          disabled={busy}
          onClick={dismiss}>
          No thanks
        </Button>
        <Button size="sm" disabled={busy} onClick={start}>
          Keep looking
        </Button>
      </div>
      {dialog}
    </section>
  )
}

export default NextSwap
