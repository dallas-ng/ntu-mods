"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowUp, Plus, X } from "lucide-react"

import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { postRequest } from "@/hooks/use-swap-me"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { MAX_LIVE_REQUESTS, MAX_WANTS, SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionHeading } from "@/components/header"
import { replaceSearchParams } from "@/hooks/use-search-params"

import { FieldError, useAction } from "./form-parts"
import IndexPicker from "./index-picker"
import { CARD_ROWS, IndexRow } from "./index-row"
import ModulePicker from "./module-picker"
import { ORDINALS, sameIndex, type Prefill } from "./utils"

interface WantRow {
  key: number
  index: string
}

/** Says when a wanted index can be had in STARS without anyone's help. */
const OpenNow = ({ want, semester }: { want: IndexRef; semester: string }) => {
  const counts = useCourseVacancies(want.code, semester)?.indexes[want.index]
  if (!counts || counts[0] <= 0) return null
  return (
    <p className="font-medium">
      Has vacancies: switch in STARS now, without a swap.
    </p>
  )
}

const RequestForm = ({
  semester,
  prefill,
  matchingOpen,
  liveRequests,
  focus,
  onPosted,
  onCancel
}: {
  semester: string
  prefill: Prefill
  matchingOpen: boolean
  liveRequests: number
  focus: boolean
  onPosted: () => void
  onCancel?: () => void
}) => {
  const [year, term] = semester.split("_")
  const { indexes: seasonIndexes, isLoading } = useSeasonIndexes(year, term)
  const nextKey = useRef(prefill.wants.length + 1)
  // One module for the whole request: STARS only swaps within a module.
  const [code, setCode] = useState(
    prefill.have?.code ?? prefill.wants[0]?.code ?? ""
  )
  const [held, setHeld] = useState(prefill.have?.index ?? "")
  const [wants, setWants] = useState<WantRow[]>(() =>
    prefill.wants.length
      ? prefill.wants
          .slice(0, MAX_WANTS)
          .map(({ index }, key) => ({ key, index }))
      : [{ key: 0, index: "" }]
  )
  const { busy, error, setError, run } = useAction()
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (focus) headingRef.current?.focus()
  }, [focus])

  const pickModule = (next: string, index = "") => {
    setHeld(index)
    if (next === code) return
    setCode(next)
    setWants([{ key: nextKey.current++, index: "" }])
  }
  const move = (from: number, to: number) =>
    setWants((all) => {
      const next = [...all]
      next.splice(to, 0, ...next.splice(from, 1))
      return next
    })

  const submit = async () => {
    const have: IndexRef = { code, index: held }
    const list: IndexRef[] = wants
      .filter((row) => row.index)
      .map(({ index }) => ({ code, index }))
    if (!code || !held)
      return setError("Choose the module and the index you have.")
    if (!list.length) return setError("Add at least one index you want.")
    if (list.some((w) => sameIndex(w, have)))
      return setError("You cannot want the index you already have.")
    if (list.some((w, i) => list.findIndex((o) => sameIndex(o, w)) !== i))
      return setError("Each wanted index can only be listed once.")
    const ok = await run(
      () => postRequest(have, list, matchingOpen),
      "Request posted"
    )
    if (!ok) return
    // A reload must not fill the form with what was just posted.
    replaceSearchParams(SWAP_PATH, "tab=mine")
    onPosted()
  }

  const cancel = onCancel && (
    <Button
      type="button"
      variant="outline"
      className={controlOnCard}
      onClick={onCancel}>
      Cancel
    </Button>
  )

  return (
    <form
      noValidate
      className={cn(cardVariants(), CARD_ROWS)}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}>
      <SectionHeading
        as="h3"
        ref={headingRef}
        tabIndex={-1}
        className="px-5 py-4 outline-none">
        New swap request
      </SectionHeading>

      {liveRequests >= MAX_LIVE_REQUESTS ? (
        <div className="space-y-3 px-5 py-4">
          <p className="text-muted-foreground text-sm">
            You have {MAX_LIVE_REQUESTS} live requests, the most allowed. Cancel
            one to post another.
          </p>
          {cancel}
        </div>
      ) : isLoading ? (
        <div className={CARD_ROWS} aria-label="Loading indexes">
          {["max-w-xl", "max-w-56", "max-w-56"].map((width, i) => (
            <div key={i} className="px-5 py-3">
              <Skeleton className={cn("h-9", width)} />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 px-5 py-3 text-sm">
            <span className="text-muted-foreground w-20 shrink-0">Module</span>
            <div className="max-w-md min-w-0 flex-1">
              <ModulePicker
                label="Module"
                value={code}
                seasonIndexes={seasonIndexes}
                onChange={(next) => pickModule(next)}
                onPickIndex={(ref) => pickModule(ref.code, ref.index)}
              />
            </div>
          </div>
          <IndexRow
            label="You have"
            code={code}
            index={held}
            semester={semester}
            picker={
              <IndexPicker
                label="Index you have"
                code={code}
                value={held}
                semester={semester}
                seasonIndexes={seasonIndexes}
                onChange={setHeld}
              />
            }
          />
          <ol className={CARD_ROWS}>
            {wants.map((row, i) => (
              <IndexRow
                as="li"
                key={row.key}
                label={wants.length > 1 ? `${ORDINALS[i]} choice` : "You want"}
                code={code}
                index={row.index}
                semester={semester}
                picker={
                  <IndexPicker
                    label={`Choice ${i + 1}`}
                    code={code}
                    value={row.index}
                    semester={semester}
                    seasonIndexes={seasonIndexes}
                    onChange={(index) =>
                      setWants((all) =>
                        all.map((w) =>
                          w.key === row.key ? { ...w, index } : w
                        )
                      )
                    }
                  />
                }
                note={
                  row.index && (
                    <OpenNow
                      want={{ code, index: row.index }}
                      semester={semester}
                    />
                  )
                }>
                {wants.length > 1 && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground"
                      disabled={i === 0}
                      aria-label={`Move choice ${i + 1} up`}
                      onClick={(e) => {
                        // In first place this button is off, so focus moves on.
                        if (i === 1)
                          (
                            e.currentTarget.nextElementSibling as HTMLElement
                          ).focus()
                        move(i, i - 1)
                      }}>
                      <ArrowUp />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground"
                      aria-label={`Remove choice ${i + 1}`}
                      onClick={() =>
                        setWants((all) => all.filter((w) => w.key !== row.key))
                      }>
                      <X />
                    </Button>
                  </>
                )}
              </IndexRow>
            ))}
          </ol>
          <div className="space-y-3 px-5 py-4">
            <FieldError error={error} />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={busy}>
                Post request
              </Button>
              {cancel}
              {wants.length < MAX_WANTS && (
                <Button
                  type="button"
                  variant="ghost"
                  className="ml-auto"
                  disabled={!code}
                  onClick={() =>
                    setWants((all) => [
                      ...all,
                      { key: nextKey.current++, index: "" }
                    ])
                  }>
                  <Plus />
                  Add another choice
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </form>
  )
}

export default RequestForm
