"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react"
import { useBoundState } from "@/state/bound.state"

import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import type { SeasonIndexes } from "@/hooks/use-season-indexes"
import { postRequest } from "@/hooks/use-swap-me"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { TRUN_DAY_MAP } from "@/lib/module-constants"
import { MAX_LIVE_REQUESTS, MAX_WANTS, SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef, MyWatch } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionHeading } from "@/components/header"
import { replaceSearchParams } from "@/hooks/use-search-params"

import { FieldError, useAction, WatchButton } from "./form-parts"
import { IndexVacancy } from "./index-vacancy"
import ModulePicker from "./module-picker"
import { sameIndex, type Prefill } from "./utils"

interface WantRow {
  key: number
  /** Empty follows the module of the index held. */
  code: string
  index: string
}

const ClassTimes = ({
  classes,
  id
}: {
  classes: Index[] | undefined
  id?: string
}) => {
  if (!classes?.length) return null
  const lines = new Set(
    classes.map(
      (c) =>
        `${c.type} ${TRUN_DAY_MAP[c.day as keyof typeof TRUN_DAY_MAP] ?? ""} ${c.time}`
    )
  )
  return (
    <p id={id} className="text-muted-foreground text-xs">
      {Array.from(lines).join(" · ")}
    </p>
  )
}

const IndexSelect = ({
  code,
  value,
  seasonIndexes,
  label,
  onChange
}: {
  code: string
  value: string
  seasonIndexes: SeasonIndexes
  label: string
  onChange: (index: string) => void
}) => {
  const indexes = Object.keys(seasonIndexes[code] ?? {}).sort()
  return (
    <Select value={value} onValueChange={onChange} disabled={!indexes.length}>
      <SelectTrigger aria-label={label} className="bg-background w-32">
        {/* Spelt out so a prefilled value shows before the list has loaded. */}
        <SelectValue placeholder="Index">{value || undefined}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {indexes.map((index) => (
          <SelectItem key={index} value={index}>
            {index}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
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

/** Indexes in the plan on this device, one tap to fill "have". */
const QuickPicks = ({
  seasonIndexes,
  onPick
}: {
  seasonIndexes: SeasonIndexes
  onPick: (ref: IndexRef) => void
}) => {
  const timetable = useBoundState((s) => s.timetables[s.timetableIndex])
  const picks = Object.entries(timetable ?? {}).filter(
    ([code, index]) => seasonIndexes[code]?.[index]
  )
  if (!picks.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground text-xs">From your timetable</span>
      {picks.map(([code, index]) => (
        <Button
          key={code}
          type="button"
          variant="outline"
          size="xs"
          className={controlOnCard}
          onClick={() => onPick({ code, index })}>
          {code} {index}
        </Button>
      ))}
    </div>
  )
}

const RequestForm = ({
  semester,
  prefill,
  matchingOpen,
  liveRequests,
  watches,
  focus
}: {
  semester: string
  prefill: Prefill
  matchingOpen: boolean
  liveRequests: number
  watches: MyWatch[]
  focus: boolean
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
    setHave({ code: "", index: "" })
    setWants([{ key: nextKey.current++, code: "", index: "" }])
    // A reload must not fill the form with what was just posted.
    replaceSearchParams(SWAP_PATH, "tab=mine")
  }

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
        <p className="text-muted-foreground text-sm">
          You have {MAX_LIVE_REQUESTS} live requests, the most allowed. Cancel
          one to post another.
        </p>
      ) : isLoading ? (
        <div className="space-y-2" aria-label="Loading indexes">
          <Skeleton className="h-9 w-full sm:w-80" />
          <Skeleton className="h-9 w-full sm:w-80" />
        </div>
      ) : (
        <>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">I have</legend>
            <QuickPicks seasonIndexes={seasonIndexes} onPick={setHave} />
            <div className="flex flex-wrap gap-2">
              <ModulePicker
                label="Module you have"
                value={have.code}
                seasonIndexes={seasonIndexes}
                onChange={(code) => setHave({ code, index: "" })}
              />
              <IndexSelect
                label="Index you have"
                code={have.code}
                value={have.index}
                seasonIndexes={seasonIndexes}
                onChange={(index) => setHave({ ...have, index })}
              />
            </div>
            <ClassTimes classes={seasonIndexes[have.code]?.[have.index]} />
            {have.index && (
              <IndexVacancy {...have} semester={semester} prefix="Now: " />
            )}
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-medium">
              I want, favourite first
            </legend>
            <ol className="space-y-3">
              {rows.map((row, i) => (
                <li key={row.key} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground w-4 text-xs tabular-nums">
                      {i + 1}
                    </span>
                    <ModulePicker
                      label={`Module for choice ${i + 1}`}
                      value={row.code}
                      seasonIndexes={seasonIndexes}
                      onChange={(code) => update(row.key, { code, index: "" })}
                    />
                    <IndexSelect
                      label={`Index for choice ${i + 1}`}
                      code={row.code}
                      value={row.index}
                      seasonIndexes={seasonIndexes}
                      onChange={(index) => update(row.key, { index })}
                    />
                    {rows.length > 1 && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move choice ${i + 1} up`}
                          disabled={i === 0}
                          onClick={() => move(i, i - 1)}>
                          <ArrowUp />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move choice ${i + 1} down`}
                          disabled={i === rows.length - 1}
                          onClick={() => move(i, i + 1)}>
                          <ArrowDown />
                        </Button>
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
                      </>
                    )}
                    {row.index && (
                      <WatchButton
                        target={{ code: row.code, index: row.index }}
                        watches={watches}
                        source="swap_page"
                      />
                    )}
                  </div>
                  <ClassTimes classes={seasonIndexes[row.code]?.[row.index]} />
                  {row.index && (
                    <>
                      <IndexVacancy
                        code={row.code}
                        index={row.index}
                        semester={semester}
                        prefix="Now: "
                      />
                      <OpenNow
                        want={row}
                        have={have.code}
                        semester={semester}
                      />
                    </>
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
                Add another
              </Button>
            )}
          </fieldset>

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
          <Button type="submit" disabled={busy}>
            Post request
          </Button>
        </>
      )}
    </form>
  )
}

export default RequestForm
