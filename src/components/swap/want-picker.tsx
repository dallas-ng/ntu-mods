"use client"

import { useRef, useState } from "react"
import { ArrowUp, X } from "lucide-react"

import { useCurrentPlan } from "@/hooks/use-current-plan"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { useSettings } from "@/hooks/use-settings"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { clashesWith } from "@/lib/clashes"
import { shortDayName } from "@/lib/format"
import { indexTypeName } from "@/lib/get-index-type"
import { ownSessions } from "@/lib/own-sessions"
import { heldWant } from "@/lib/swap/board-view"
import {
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
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { SearchField } from "@/components/ui/search-field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import InfoTip from "@/components/timetable/info-tip"

import { Field } from "./form-parts"
import { clashText, IndexClasses } from "./index-row"

const READY_NOTE = "Someone has this and wants yours."

/** Always shown. One without classes is disabled. */
const WEEKDAYS = [1, 2, 3, 4, 5]

/**
 * One row in every view: a tick or a place, the index, then its classes. On
 * phones the classes go under the index, on the same line spacing.
 */
const Row = ({
  lead,
  code,
  semester,
  members,
  still,
  aside,
  children
}: {
  lead: React.ReactNode
  code: string
  semester: string
  members: string[]
  /** The whole row is one tick, so its classes are not buttons. */
  still?: boolean
  /** At the right end of the first line. */
  aside?: React.ReactNode
  /** Notes, under the classes. */
  children?: React.ReactNode
}) => (
  <>
    <span className="flex h-6 w-4 shrink-0 items-center tabular-nums">
      {lead}
    </span>
    <div className="flex min-w-0 flex-1 gap-x-3 gap-y-1 max-sm:flex-wrap">
      <span className="w-18 shrink-0 leading-6 font-medium tabular-nums">
        {members.length > 1 ? `${members.length} indexes` : members[0]}
      </span>
      {aside && (
        <div className="ml-auto flex h-6 shrink-0 items-center sm:order-last">
          {aside}
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-1 max-sm:basis-full">
        <div inert={still}>
          <IndexClasses code={code} index={members[0]} semester={semester} />
        </div>
        <div className="text-muted-foreground text-xs empty:hidden">
          {children}
        </div>
      </div>
    </div>
  </>
)

const ROW = "flex gap-2 px-3 py-2.5 sm:gap-3"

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
  // On phones the list has a drawer of its own, and the form shows the order.
  const { isMobile } = useSettings()
  const [choosing, setChoosing] = useState(false)
  const chooseRef = useRef<HTMLButtonElement>(null)
  const [mode, setMode] = useState("time")
  const [pickedType, setType] = useState("")
  const [pickedDay, setDay] = useState("")
  const [query, setQuery] = useState("")
  const byTime = mode === "time"
  const classes = indexes.flatMap((index) => own[index])
  const types = waiting ? [] : [...new Set(classes.map((s) => s.type))].sort()
  // A class or day only counts while the module has it.
  const type = types.find((t) => t === pickedType) ?? ""
  const isType = (s: Index) => !type || s.type === type
  const days = [...new Set(classes.filter(isType).map((s) => s.day))]
    .filter((d) => d > 0)
    .sort()
  const day = days.includes(Number(pickedDay)) ? pickedDay : ""
  const rows = waiting
    ? []
    : byTime
      ? groups.filter(
          ([first]) =>
            !(day || type) ||
            own[first].some((s) => isType(s) && (!day || String(s.day) === day))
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

  // A time can need more room than is left, while single indexes still fit.
  const tooBig = rows.some(
    (members) => members.filter((i) => !wanted.includes(i)).length > room
  )

  const clashNote = (members: string[]) =>
    clashText(members, (index) =>
      clashesWith(all[index] ?? [], plan, seasonIndexes, code)
    )

  const row = (members: string[]) => {
    const [first] = members
    const picked = members.filter((index) => wanted.includes(index))
    const rest = members.filter((index) => !wanted.includes(index))
    const checked = !rest.length
    const left = members.reduce(
      (sum, index) => sum + (vacancies?.[index]?.[0] ?? 0),
      0
    )
    const clashes = clashNote(members)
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
            ROW,
            "transition-colors",
            checked || rest.length <= room
              ? "hover:bg-accent cursor-pointer"
              : "opacity-50"
          )}>
          <Row
            {...{ code, semester, members }}
            still
            lead={
              <Checkbox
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
            }
            aside={
              vacancies && (
                <p
                  className={cn(
                    "text-xs",
                    VACANCY_TONE_CLASS[vacancyTone([left, 0])]
                  )}>
                  {vacancyLabel([left, 0])}
                </p>
              )
            }>
            {shared && !byTime && classGroups.size > 0 && (
              <p>Group {[...classGroups].join(", ")}</p>
            )}
            {isMine(first) && <p>Same time as yours</p>}
            {picked.length > 0 && !checked && (
              <p>You picked {picked.join(", ")}. Tick to add the rest.</p>
            )}
            {members.some(ready) && (
              <p className="text-success">{READY_NOTE}</p>
            )}
            {clashes && <p>{clashes}</p>}
          </Row>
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

  const list = "divide-border divide-y rounded-lg border text-sm"
  // `relative` keeps the hidden checkbox inputs inside, or they make the dialog
  // scroll.
  const scrolls = "relative h-68 overflow-y-auto"
  const hint =
    room > 0 ? (
      tooBig ? (
        `This request has room for ${room} more. For a bigger time, pick by index.`
      ) : (
        "Tick all that work for you. You end up with one."
      )
    ) : (
      <>
        That is the most one request can hold. Untick one to add another.
        <InfoTip tap title="Request limit">
          It stops spammers and bad actors from asking for every index, so the
          requests you see are real.
        </InfoTip>
      </>
    )
  const noIndexes = !!code && !indexes.length && !wants.length
  const emptyText = !code
    ? "Choose a module to see its indexes."
    : noIndexes
      ? `${code} has no other index to swap for.`
      : waiting
        ? "Choose the index you have to see the others."
        : "No indexes found"

  const tabs = (
    <Tabs
      value={ordering && !isMobile ? "" : mode}
      onValueChange={(next) => {
        setMode(next)
        setOrdering(false)
      }}
      className="max-md:w-full">
      <TabsList aria-label="Pick by" className="max-md:w-full">
        <TabsTrigger value="time" disabled={waiting}>
          By time
        </TabsTrigger>
        <TabsTrigger value="index" disabled={waiting}>
          By index
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
  const filters = byTime ? (
    <div className="flex flex-wrap gap-2">
      <Select
        value={type || "all"}
        onValueChange={(next) => setType(next === "all" ? "" : next)}
        disabled={types.length < 2}>
        <SelectTrigger
          aria-label="Class"
          className="w-28 px-2.5 max-md:min-w-22 max-md:flex-1">
          <SelectValue>{type ? indexTypeName(type) : "Class"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Any class</SelectItem>
          {types.map((t) => (
            <SelectItem key={t} value={t}>
              {indexTypeName(t)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <ToggleGroup
        type="single"
        variant="outline"
        aria-label="Day"
        className="max-md:grow"
        disabled={waiting}
        value={day || "all"}
        onValueChange={(next) => setDay(next === "all" ? "" : next)}>
        <ToggleGroupItem
          value="all"
          className="w-7 min-w-7 px-0 max-md:flex-1 md:w-8">
          All
        </ToggleGroupItem>
        {[...new Set([...WEEKDAYS, ...days])].map((d) => (
          <ToggleGroupItem
            key={d}
            value={String(d)}
            disabled={!days.includes(d)}
            aria-label={shortDayName(d)}
            title={shortDayName(d)}
            className="w-7 min-w-7 px-0 max-md:flex-1 md:w-8">
            {shortDayName(d)[0]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  ) : (
    <SearchField
      wrapperClassName="md:min-w-48 md:flex-1"
      aria-label="Search indexes"
      placeholder="Search index, day or time"
      value={query}
      onChange={(event) => setQuery(event.target.value)}
      // Not the form's submit.
      onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
    />
  )
  const indexRows = (
    <>
      {rows.map(row)}
      {!rows.length && <EmptyRow>{emptyText}</EmptyRow>}
    </>
  )
  const orderRows = (
    <>
      {wants.map((choice, i) => (
        <li key={choice.indexes[0]} className={ROW}>
          <Row
            {...{ code, semester }}
            members={choice.indexes}
            lead={<span className="text-muted-foreground">{i + 1}</span>}
            aside={
              <div className="text-muted-foreground -mr-2 flex">
                {i > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${labels[i]} up`}
                    onClick={() => moveUp(i)}>
                    <ArrowUp />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${labels[i]}`}
                  onClick={() =>
                    onChange((last) => withoutIndexes(last, choice.indexes))
                  }>
                  <X />
                </Button>
              </div>
            }>
            {!choice.any && choice.indexes.length > 1 && (
              <p>{orList(choice.indexes)}</p>
            )}
            <p className="empty:hidden">{clashNote(choice.indexes)}</p>
          </Row>
        </li>
      ))}
    </>
  )

  if (isMobile)
    return (
      <Field
        label="What would you take instead?"
        hint={
          waiting || noIndexes
            ? emptyText
            : wants.length
              ? "We try the first one first."
              : "Choose all that work for you. You end up with one."
        }>
        <Button
          ref={chooseRef}
          type="button"
          // The next step until something is picked, then Post request is.
          variant={waiting || noIndexes || wants.length ? "outline" : "default"}
          aria-haspopup="dialog"
          className="w-full"
          disabled={waiting || noIndexes}
          onClick={() => setChoosing(true)}>
          {wants.length ? "Change indexes" : "Choose indexes"}
        </Button>
        {wants.length > 0 && <ol className={list}>{orderRows}</ol>}
        <ResponsiveModal
          open={choosing}
          onOpenChange={setChoosing}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            chooseRef.current?.focus()
          }}
          fill
          title="Choose indexes"
          description={hint}
          showDescription
          footer={
            <Button
              type="button"
              className="w-full"
              onClick={() => setChoosing(false)}>
              Done{wants.length > 0 && ` (${wants.length})`}
            </Button>
          }>
          <div className="flex h-full flex-col gap-2 px-3 pb-3">
            {tabs}
            {filters}
            <ul key={mode} className={cn(list, scrolls, "h-auto flex-1")}>
              {indexRows}
            </ul>
          </div>
        </ResponsiveModal>
      </Field>
    )

  return (
    <Field
      label={ordering ? "Your order" : "What would you take instead?"}
      hint={ordering ? "We try the first one first." : hint}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {tabs}
          {!ordering && filters}
          <Button
            type="button"
            variant="outline"
            aria-pressed={ordering}
            className="aria-pressed:bg-accent ml-auto px-3"
            disabled={waiting}
            onClick={() => setOrdering(!ordering)}>
            Order{wants.length > 0 && ` (${wants.length})`}
          </Button>
        </div>
        {ordering ? (
          <ol className={cn(list, scrolls)}>
            {orderRows}
            {!wants.length && (
              <EmptyRow>What you tick shows here, best first.</EmptyRow>
            )}
          </ol>
        ) : (
          // Each way starts at its top.
          <ul key={mode} className={cn(list, scrolls)}>
            {indexRows}
          </ul>
        )}
      </div>
    </Field>
  )
}

export default WantPicker
