"use client"

import { useState } from "react"

import { useCurrentPlan } from "@/hooks/use-current-plan"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { clashesWith } from "@/lib/clashes"
import { shortDayName } from "@/lib/format"
import { ownSessions } from "@/lib/own-sessions"
import { heldWant } from "@/lib/swap/board-view"
import {
  indexTimes,
  one,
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
import { Checkbox } from "@/components/ui/checkbox"
import { SearchField } from "@/components/ui/search-field"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

import { clashText, IndexClasses } from "./index-row"

const READY_NOTE = "Someone has this and wants yours."

/** Fewer rows than this are quicker to read than to filter. */
const FILTER_FROM = 7

/**
 * Every other index of a module to tick, by time or one by one. Both ways fill
 * the same ranked list, so a request can mix them.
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
  const vacancies = useCourseVacancies(code, semester)?.indexes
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
  // With one index at each time, both ways are the same list.
  const both = groups.length < indexes.length

  const [mode, setMode] = useState("time")
  const [day, setDay] = useState("")
  const [query, setQuery] = useState("")
  const byTime = both && mode === "time"
  const days = [
    ...new Set(indexes.flatMap((index) => own[index].map((s) => s.day)))
  ]
    .filter((d) => d > 0)
    .sort()
  const byDay = byTime && groups.length >= FILTER_FROM && days.length > 1
  const search = !byTime && indexes.length >= FILTER_FROM
  const rows = byTime
    ? groups.filter(
        ([first]) =>
          !byDay || !day || own[first].some((s) => String(s.day) === day)
      )
    : indexes
        .filter(
          (index) =>
            !search ||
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
                {byTime && (members.length > 3 ? count : members.join(", "))}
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
              {both && !byTime && classGroups.size > 0 && (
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
              {clashes && <p className="text-destructive">{clashes}</p>}
            </div>
          </div>
        </label>
      </li>
    )
  }

  return (
    <div className="space-y-2.5">
      {(both || search) && (
        <div className="flex flex-wrap items-center gap-2">
          {both && (
            <Tabs value={mode} onValueChange={setMode}>
              <TabsList aria-label="Pick by">
                <TabsTrigger value="time">By time</TabsTrigger>
                <TabsTrigger value="index">By index</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {byDay && (
            <ToggleGroup
              type="single"
              variant="outline"
              aria-label="Day"
              value={day || "all"}
              onValueChange={(next) => setDay(next === "all" ? "" : next)}>
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              {days.map((d) => (
                <ToggleGroupItem key={d} value={String(d)}>
                  {shortDayName(d)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          {search && (
            <SearchField
              wrapperClassName="min-w-48 flex-1"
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
        </div>
      )}
      <ul className="divide-border max-h-72 divide-y overflow-y-auto rounded-lg border text-sm">
        {rows.map(row)}
        {!rows.length && (
          <li className="text-muted-foreground px-3 py-2.5">
            No indexes found
          </li>
        )}
      </ul>
      {room === 0 && (
        <p className="text-muted-foreground text-xs">
          That is the most one request can hold. Untick one to add another.
        </p>
      )}
    </div>
  )
}

export default WantPicker
