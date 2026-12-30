"use client"

import { useState } from "react"
import { ArrowUp, X } from "lucide-react"

import { useCurrentPlan } from "@/hooks/use-current-plan"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { clashesWith } from "@/lib/clashes"
import { shortDayName } from "@/lib/format"
import { ownSessions } from "@/lib/own-sessions"
import { heldWant } from "@/lib/swap/board-view"
import {
  choiceLabel,
  choiceLabels,
  indexTimes,
  one,
  orList,
  searchIndex,
  wantedIndexes,
  withoutIndexes,
  type Choice
} from "@/lib/swap/choices"
import { MAX_CHOICES, MAX_WANTS } from "@/lib/swap/config"
import { cn } from "@/lib/utils"
import {
  VACANCY_TONE_CLASS,
  vacancyLabel,
  vacancyTone
} from "@/lib/vacancy/format"
import type { SeasonIndexes } from "@/types/data"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { SearchField } from "@/components/ui/search-field"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import InfoTip from "@/components/timetable/info-tip"

import { Field } from "./form-parts"
import { clashText, IndexClasses } from "./index-row"

const READY_NOTE = "Someone has this and wants yours."

/** Always shown. One without classes is disabled. */
const WEEKDAYS = [1, 2, 3, 4, 5]

/** One choice in the ranked list. */
const ChoiceRow = ({
  label,
  time,
  place,
  onUp,
  onRemove
}: {
  label: string
  time?: string
  place: number
  /** Left out for the first. */
  onUp?: () => void
  onRemove: () => void
}) => (
  <li className="flex items-start gap-1 py-1.75 pr-1 pl-3">
    <span className="text-muted-foreground w-5 shrink-0 py-1.5 tabular-nums">
      {place}
    </span>
    <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 py-1.5 tabular-nums">
      {label}
      {time && !label.includes(time) && (
        <span className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
          {time.split(" + ").map((part) => (
            <span key={part} className="whitespace-nowrap">
              {part}
            </span>
          ))}
        </span>
      )}
    </p>
    {onUp && (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        aria-label={`Move ${label} up`}
        onClick={onUp}>
        <ArrowUp />
      </Button>
    )}
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground"
      aria-label={`Remove ${label}`}
      onClick={onRemove}>
      <X />
    </Button>
  </li>
)

/** What an empty list says, in the middle of it. */
const EmptyRow = ({ children }: { children: React.ReactNode }) => (
  <li className="text-muted-foreground grid h-full place-items-center px-3 py-2.5 text-center">
    {children}
  </li>
)

/**
 * Every other index of a module to tick, by time or one by one, and the ranked
 * list that fills. One shows at a time, at one height, so the dialog does not
 * grow with each tick, or when a module is picked.
 */
const WantPicker = ({
  code,
  held,
  semester,
  seasonIndexes,
  wants,
  onChange
}: {
  code: string
  held: string
  semester: string
  seasonIndexes: SeasonIndexes
  wants: Choice[]
  onChange: (change: (wants: Choice[]) => Choice[]) => void
}) => {
  const vacancies = useCourseVacancies(code, semester, !!code)?.indexes
  const { board } = useSwapBoard()
  const plan = useCurrentPlan()
  const all = seasonIndexes[code] ?? {}
  const times = indexTimes(all)
  const own = ownSessions(all)

  const ready = (index: string) =>
    !!board?.offers?.some(
      (offer) =>
        offer.code === code &&
        offer.index === index &&
        heldWant(offer, { [code]: held })
    )
  const isMine = (index: string) =>
    !!held && !!times.get(index) && times.get(index) === times.get(held)
  const starts = (index: string) => {
    const [first] = own[index]
    return first ? `${first.day || 9} ${first.time}` : ""
  }
  // A swap that is ready comes first, their own time last.
  const indexes = Object.keys(all)
    .filter((index) => index !== held)
    .sort(
      (a, b) =>
        Number(isMine(a)) - Number(isMine(b)) ||
        Number(ready(b)) - Number(ready(a)) ||
        starts(a).localeCompare(starts(b)) ||
        a.localeCompare(b)
    )
  const groups = [...new Set(indexes.map((index) => times.get(index)))].map(
    (time) => indexes.filter((index) => times.get(index) === time)
  )
  const shared = groups.length < indexes.length

  // Their own index comes first, unless a link or an edit brought picks along.
  const [prefilled] = useState(wants.length > 0)
  const waiting = !held && !prefilled
  const [ordering, setOrdering] = useState(false)
  const [mode, setMode] = useState("time")
  const [day, setDay] = useState("")
  const [query, setQuery] = useState("")
  const byTime = mode === "time"
  const days = [
    ...new Set(indexes.flatMap((index) => own[index].map((s) => s.day)))
  ]
    .filter((d) => d > 0)
    .sort()
  const rows = waiting
    ? []
    : byTime
      ? groups.filter(
          ([first]) => !day || own[first].some((s) => String(s.day) === day)
        )
      : indexes
          .filter((index) =>
            searchIndex(
              index,
              own[index].length ? own[index] : all[index],
              query
            )
          )
          .map((index) => [index])

  const wanted = wantedIndexes(wants)
  const room = wants.length < MAX_CHOICES ? MAX_WANTS - wanted.length : 0

  const row = (members: string[]) => {
    const [first] = members
    const picked = members.filter((index) => wanted.includes(index))
    const rest = members.filter((index) => !wanted.includes(index))
    const checked = !rest.length
    const left = members.reduce(
      (sum, index) => sum + (vacancies?.[index]?.[0] ?? 0),
      0
    )
    const clashes = clashText(members, (index) =>
      clashesWith(all[index], plan, seasonIndexes, code)
    )
    const count = `${members.length} ${members.length === 1 ? "index" : "indexes"}`
    // What tells apart indexes at the same time.
    const classGroups = new Set(
      own[first].filter((s) => s.type !== "LEC").map((s) => s.group)
    )
    classGroups.delete("")
    return (
      <li key={first}>
        <label
          className={cn(
            "flex gap-3 px-3 py-2.5 transition-colors",
            checked || rest.length <= room
              ? "hover:bg-accent cursor-pointer"
              : "opacity-50"
          )}>
          <Checkbox
            className="mt-1"
            checked={checked}
            disabled={!checked && rest.length > room}
            aria-label={
              byTime
                ? `${times.get(first) || "No classes listed"}, ${count}`
                : [first, times.get(first)].filter(Boolean).join(", ")
            }
            onCheckedChange={() =>
              onChange((last) =>
                checked
                  ? withoutIndexes(last, members, !byTime)
                  : [
                      ...last,
                      rest.length > 1
                        ? { any: true, indexes: rest }
                        : one(rest[0])
                    ]
              )
            }
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
                {!byTime && (
                  <span className="font-medium tabular-nums">{first}</span>
                )}
                {/* The whole row is one tick, so its classes are not buttons. */}
                <div inert>
                  <IndexClasses code={code} index={first} semester={semester} />
                </div>
              </div>
              <p className="text-muted-foreground text-xs">
                {/* In words, not red: most times clash with something. */}
                {clashes}
                {clashes && (byTime || vacancies) && " · "}
                {/* The numbers, where the order goes by them and not the time. */}
                {byTime &&
                  (members.length === 1 ||
                  choiceLabel({ any: true, indexes: members }, times) ===
                    orList(members)
                    ? members.join(", ")
                    : count)}
                {byTime && vacancies && " · "}
                {vacancies && (
                  <span className={VACANCY_TONE_CLASS[vacancyTone([left, 0])]}>
                    {byTime
                      ? vacancyLabel([left, 0]).toLowerCase()
                      : vacancyLabel([left, 0])}
                  </span>
                )}
              </p>
            </div>
            <div className="text-xs empty:hidden">
              {shared && !byTime && classGroups.size > 0 && (
                <p className="text-muted-foreground">
                  Group {[...classGroups].join(", ")}
                </p>
              )}
              {isMine(first) && (
                <p className="text-muted-foreground">Same time as yours</p>
              )}
              {picked.length > 0 && !checked && (
                <p className="text-muted-foreground">
                  You picked {picked.join(", ")}. Tick to add the rest.
                </p>
              )}
              {members.some(ready) && (
                <p className="text-success">{READY_NOTE}</p>
              )}
            </div>
          </div>
        </label>
      </li>
    )
  }

  const labels = choiceLabels(wants, times, held)
  const moveUp = (i: number) =>
    onChange((last) => {
      const next = [...last]
      next.splice(i - 1, 0, ...next.splice(i, 1))
      return next
    })

  const list =
    "divide-border relative h-68 divide-y overflow-y-auto rounded-lg border text-sm"

  return (
    <Field
      label={ordering ? "Your order" : "What would you take instead?"}
      hint={
        ordering ? (
          "We try the first one first."
        ) : room > 0 ? (
          "Tick all that work for you. You end up with one."
        ) : (
          <>
            That is the most one request can hold. Untick one to add another.
            <InfoTip tap title="Why is there a limit?">
              It stops spammers and bad actors from asking for every index, so
              the requests you see are real.
            </InfoTip>
          </>
        )
      }>
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {!ordering && (
            <>
              <Tabs value={mode} onValueChange={setMode}>
                <TabsList aria-label="Pick by">
                  <TabsTrigger value="time" disabled={waiting}>
                    By time
                  </TabsTrigger>
                  <TabsTrigger value="index" disabled={waiting}>
                    By index
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              {byTime && (
                <ToggleGroup
                  type="single"
                  variant="outline"
                  aria-label="Day"
                  disabled={waiting}
                  className="max-sm:order-last"
                  value={day || "all"}
                  onValueChange={(next) => setDay(next === "all" ? "" : next)}>
                  <ToggleGroupItem value="all" className="w-11 px-0">
                    All
                  </ToggleGroupItem>
                  {[...new Set([...WEEKDAYS, ...days])].map((d) => (
                    <ToggleGroupItem
                      key={d}
                      value={String(d)}
                      disabled={!days.includes(d)}
                      className="w-11 px-0">
                      {shortDayName(d)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )}
              {!byTime && (
                <SearchField
                  wrapperClassName="min-w-48 flex-1 max-sm:order-last max-sm:basis-full"
                  aria-label="Search indexes"
                  placeholder="Search index, day or time"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  // Not the form's submit.
                  onKeyDown={(event) =>
                    event.key === "Enter" && event.preventDefault()
                  }
                />
              )}
            </>
          )}
          <Button
            type="button"
            variant="outline"
            className="ml-auto"
            disabled={waiting}
            onClick={() => setOrdering(!ordering)}>
            {ordering
              ? "Back to indexes"
              : `Your order${wants.length ? ` (${wants.length})` : ""}`}
          </Button>
        </div>
        {ordering ? (
          <ol className={list}>
            {wants.map((choice, i) => (
              <ChoiceRow
                key={choice.indexes[0]}
                label={labels[i]}
                time={times.get(choice.indexes[0])}
                place={i + 1}
                onUp={i > 0 ? () => moveUp(i) : undefined}
                onRemove={() =>
                  onChange((last) => withoutIndexes(last, choice.indexes))
                }
              />
            ))}
            {!wants.length && (
              <EmptyRow>What you tick shows here, best first.</EmptyRow>
            )}
          </ol>
        ) : (
          <ul
            // Each way starts at its top. `relative` in `list` keeps the hidden
            // checkbox inputs inside, or they make the dialog scroll.
            key={mode}
            className={list}>
            {rows.map(row)}
            {!rows.length && (
              <EmptyRow>
                {!code
                  ? "Choose a module to see its indexes."
                  : indexes.length || wants.length
                    ? waiting
                      ? "Choose the index you have to see the others."
                      : "No indexes found"
                    : `${code} has no other index to swap for.`}
              </EmptyRow>
            )}
          </ul>
        )}
      </div>
    </Field>
  )
}

export default WantPicker
