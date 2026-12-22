"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowUp, Plus, X } from "lucide-react"

import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { postRequest } from "@/hooks/use-swap-me"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { mergeVenues } from "@/lib/common-lecture"
import { MAX_LIVE_REQUESTS, MAX_WANTS, SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionHeading } from "@/components/header"
import { IndexCommandItem } from "@/components/timetable/index-option"
import { replaceSearchParams } from "@/hooks/use-search-params"

import { FieldError, useAction } from "./form-parts"
import IndexPicker from "./index-picker"
import ModulePicker from "./module-picker"
import { sameIndex, type Prefill } from "./utils"

interface WantRow {
  key: number
  index: string
}

const classKey = (c: Index) => `${c.type}|${c.day}|${c.time}|${c.venue}`

/** An index's classes, or only those that differ from the ones `held`. */
const ClassTile = ({
  classes,
  held
}: {
  classes: Index[] | undefined
  held?: Index[]
}) => {
  if (!classes?.length) return null
  const kept = new Set(held && mergeVenues(held).map(classKey))
  const shown = mergeVenues(classes).filter((c) => !kept.has(classKey(c)))
  return (
    <div className="bg-background space-y-2 rounded-lg p-3 text-sm">
      {held &&
        (shown.length ? (
          <p className="text-muted-foreground text-xs">What changes</p>
        ) : (
          <p>No new classes</p>
        ))}
      {shown.map((c, i) => (
        <IndexCommandItem key={i} index={c} />
      ))}
    </div>
  )
}

/** Says when a wanted index can be had in STARS without anyone's help. */
const OpenNow = ({ want, semester }: { want: IndexRef; semester: string }) => {
  const counts = useCourseVacancies(want.code, semester)?.indexes[want.index]
  if (!counts || counts[0] <= 0) return null
  return (
    <p className="text-sm font-medium">
      {want.index} has vacancies: you can switch in STARS now without a swap.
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
      className={cn(cardVariants(), "space-y-4 p-5")}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}>
      <SectionHeading
        as="h3"
        ref={headingRef}
        tabIndex={-1}
        className="outline-none">
        New swap request
      </SectionHeading>

      {liveRequests >= MAX_LIVE_REQUESTS ? (
        <>
          <p className="text-muted-foreground text-sm">
            You have {MAX_LIVE_REQUESTS} live requests, the most allowed. Cancel
            one to post another.
          </p>
          {cancel}
        </>
      ) : isLoading ? (
        <>
          <div
            className="grid gap-x-6 gap-y-4 md:grid-cols-2"
            aria-label="Loading indexes">
            {["md:col-span-2 md:w-[calc(50%-0.75rem)]", "", ""].map(
              (width, i) => (
                <div key={i} className={cn("space-y-2", width)}>
                  <div className="flex h-5 items-center">
                    <Skeleton className="h-4 w-20" />
                  </div>
                  <Skeleton className="h-9" />
                </div>
              )
            )}
          </div>
          <Skeleton className="h-9 w-32" />
        </>
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <p className="text-sm font-medium">Module</p>
              <ModulePicker
                label="Module"
                value={code}
                seasonIndexes={seasonIndexes}
                onChange={(next) => pickModule(next)}
                onPickIndex={(ref) => pickModule(ref.code, ref.index)}
              />
            </div>
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-2 text-sm font-medium">
                Index you have
              </legend>
              <IndexPicker
                label="Index you have"
                code={code}
                value={held}
                semester={semester}
                seasonIndexes={seasonIndexes}
                onChange={setHeld}
              />
              <ClassTile classes={seasonIndexes[code]?.[held]} />
            </fieldset>

            <fieldset className="min-w-0 space-y-3">
              <legend className="mb-2 text-sm font-medium">
                {wants.length > 1
                  ? "Indexes you want, best first"
                  : "Index you want"}
              </legend>
              <ol className="space-y-3">
                {wants.map((row, i) => (
                  <li key={row.key} className="space-y-2">
                    <div className="flex items-center gap-1">
                      <div className="min-w-0 flex-1">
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
                      </div>
                      {wants.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={i === 0}
                          aria-label={`Move choice ${i + 1} up`}
                          onClick={(e) => {
                            // In first place this button is off, so focus moves on.
                            if (i === 1)
                              (
                                e.currentTarget
                                  .nextElementSibling as HTMLElement
                              ).focus()
                            move(i, i - 1)
                          }}>
                          <ArrowUp />
                        </Button>
                      )}
                      {wants.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove choice ${i + 1}`}
                          onClick={() =>
                            setWants((all) =>
                              all.filter((w) => w.key !== row.key)
                            )
                          }>
                          <X />
                        </Button>
                      )}
                    </div>
                    <ClassTile
                      classes={seasonIndexes[code]?.[row.index]}
                      held={seasonIndexes[code]?.[held]}
                    />
                    {row.index && (
                      <OpenNow
                        want={{ code, index: row.index }}
                        semester={semester}
                      />
                    )}
                  </li>
                ))}
              </ol>
              {wants.length < MAX_WANTS && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={controlOnCard}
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
            </fieldset>
          </div>

          <FieldError error={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              Post request
            </Button>
            {cancel}
          </div>
        </>
      )}
    </form>
  )
}

export default RequestForm
