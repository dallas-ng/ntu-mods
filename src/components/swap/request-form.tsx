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
import { Alert, AlertDescription } from "@/components/ui/alert"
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
  /** Empty follows the module of the index held. */
  code: string
  index: string
}

const ORDINALS = ["1st", "2nd", "3rd", "4th", "5th"]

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
const OpenNow = ({
  want,
  have,
  semester
}: {
  want: IndexRef
  have: string
  semester: string
}) => {
  const counts = useCourseVacancies(want.code, semester)?.indexes[want.index]
  if (!counts || counts[0] <= 0) return null
  return (
    <p className="text-sm font-medium">
      {want.index} has vacancies:{" "}
      {want.code === have
        ? "you can switch in STARS now without a swap."
        : "you can add it in STARS now without a swap."}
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
  const [have, setHave] = useState({
    code: prefill.have?.code ?? "",
    index: prefill.have?.index ?? ""
  })
  const [wants, setWants] = useState<WantRow[]>(() =>
    prefill.wants.length
      ? prefill.wants.slice(0, MAX_WANTS).map((w, i) => ({ key: i, ...w }))
      : [{ key: 0, code: "", index: "" }]
  )
  const { busy, error, setError, run } = useAction()
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (focus) headingRef.current?.focus()
  }, [focus])

  const rows = wants.map((row) => ({ ...row, code: row.code || have.code }))
  const chosen = rows.filter((row) => row.code && row.index)
  const update = (key: number, patch: Partial<WantRow>) =>
    setWants((all) =>
      all.map((row) => (row.key === key ? { ...row, ...patch } : row))
    )
  const move = (from: number, to: number) =>
    setWants((all) => {
      const next = [...all]
      next.splice(to, 0, ...next.splice(from, 1))
      return next
    })
  const crossModule =
    have.code !== "" && chosen.some((row) => row.code !== have.code)

  const submit = async () => {
    const list: IndexRef[] = chosen.map(({ code, index }) => ({ code, index }))
    if (!have.code || !have.index)
      return setError("Choose the module and index you have.")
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
            className="grid gap-6 md:grid-cols-2"
            aria-label="Loading indexes">
            {[0, 1].map((side) => (
              <div key={side} className="space-y-2">
                <div className="flex h-5 items-center">
                  <Skeleton className="h-4 w-20" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Skeleton className="h-9" />
                  <Skeleton className="h-9" />
                </div>
              </div>
            ))}
          </div>
          <Skeleton className="h-9 w-32" />
        </>
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-2">
            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-2 text-sm font-medium">You have</legend>
              <div className="grid grid-cols-2 gap-2">
                <ModulePicker
                  label="Module you have"
                  value={have.code}
                  seasonIndexes={seasonIndexes}
                  onChange={(code) => setHave({ code, index: "" })}
                  onPickIndex={setHave}
                />
                <IndexPicker
                  label="Index you have"
                  code={have.code}
                  value={have.index}
                  semester={semester}
                  seasonIndexes={seasonIndexes}
                  onChange={(index) => setHave({ ...have, index })}
                />
              </div>
              <ClassTile classes={seasonIndexes[have.code]?.[have.index]} />
            </fieldset>

            <fieldset className="min-w-0 space-y-3">
              <legend className="mb-2 text-sm font-medium">You want</legend>
              <ol className="space-y-4">
                {rows.map((row, i) => (
                  <li key={row.key} className="space-y-2">
                    {rows.length > 1 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground text-sm">
                          {ORDINALS[i]} choice
                        </span>
                        <span className="flex gap-1">
                          {i > 0 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Move choice ${i + 1} up`}
                              onClick={(e) => {
                                // First place has no such button to stay on.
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
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <ModulePicker
                        label={`Module for choice ${i + 1}`}
                        value={row.code}
                        seasonIndexes={seasonIndexes}
                        onChange={(code) =>
                          update(row.key, { code, index: "" })
                        }
                      />
                      <IndexPicker
                        label={`Index for choice ${i + 1}`}
                        code={row.code}
                        value={row.index}
                        semester={semester}
                        seasonIndexes={seasonIndexes}
                        onChange={(index) => update(row.key, { index })}
                      />
                    </div>
                    <ClassTile
                      classes={seasonIndexes[row.code]?.[row.index]}
                      held={
                        row.code === have.code
                          ? seasonIndexes[have.code]?.[have.index]
                          : undefined
                      }
                    />
                    {row.index && (
                      <OpenNow
                        want={row}
                        have={have.code}
                        semester={semester}
                      />
                    )}
                  </li>
                ))}
              </ol>
              {rows.length < MAX_WANTS && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={controlOnCard}
                  onClick={() =>
                    setWants((all) => [
                      ...all,
                      { key: nextKey.current++, code: "", index: "" }
                    ])
                  }>
                  <Plus />
                  Add another choice
                </Button>
              )}
            </fieldset>
          </div>

          {crossModule && (
            <Alert variant="warning" role="note">
              <AlertDescription>
                This swaps different modules. STARS cannot swap these for you:
                you each drop one module and add the other, and someone else
                could take the place in between.
              </AlertDescription>
            </Alert>
          )}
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
