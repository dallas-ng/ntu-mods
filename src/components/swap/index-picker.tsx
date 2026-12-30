"use client"

import { useState } from "react"
import { ChevronDown, Plus } from "lucide-react"

import { useCurrentPlan } from "@/hooks/use-current-plan"
import type { SeasonIndexes } from "@/types/data"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { commonLectures, mergeVenues } from "@/lib/common-lectures"
import { heldWant } from "@/lib/swap/board-view"
import { ownSessions } from "@/lib/own-sessions"
import { indexTimes, sameTime, searchIndex } from "@/lib/swap/choices"
import { clashesWith } from "@/lib/clashes"
import { cn } from "@/lib/utils"
import {
  VACANCY_TONE_CLASS,
  vacancyLabel,
  vacancyTone
} from "@/lib/vacancy/format"
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from "@/components/ui/command"
import {
  IndexListHeader,
  IndexOption
} from "@/components/timetable/index-option"

import { Picker } from "./form-parts"
import { clashText } from "./index-row"
import { IndexVacancy } from "./index-vacancy"

export const READY_NOTE = "Someone has this and wants yours."

/** Picking a whole time, for the wanted picker. */
export interface TimePicking {
  /** Index -> "2nd", for those in a time they already picked. */
  placed: Map<string, string>
  /** How many more indexes the request has room for. */
  room: number
  onPick: (indexes: string[]) => void
}

const Results = ({
  code,
  value,
  semester,
  seasonIndexes,
  exclude,
  held,
  showNotes,
  times: picking,
  onPick
}: {
  code: string
  value: string
  semester: string
  seasonIndexes: SeasonIndexes
  exclude: string[]
  held?: string
  showNotes?: boolean
  times?: TimePicking
  onPick: (index: string) => void
}) => {
  const [query, setQuery] = useState("")
  const vacancies = useCourseVacancies(code, semester)
  const { board } = useSwapBoard()
  const plan = useCurrentPlan()
  const lectures = commonLectures(seasonIndexes[code] ?? {})
  const hasCommonLecture = lectures.length > 0
  const all = seasonIndexes[code] ?? {}
  const times = indexTimes(all)
  const own = ownSessions(all)
  // The times they opened, to see the indexes in them.
  const [opened, setOpened] = useState<string[]>([])
  const offers = new Map(
    showNotes
      ? board?.offers
          ?.filter((offer) => offer.code === code)
          .map((offer) => [offer.index, offer])
      : []
  )
  const ready = (index: string) => {
    const offer = offers.get(index)
    return !!held && !!offer && !!heldWant(offer, { [code]: held })
  }
  const open = Object.keys(all).filter((index) => !exclude.includes(index))
  const indexes = open
    // By the classes that differ, so a shared lecture does not match them all.
    .filter((index) =>
      searchIndex(index, own[index].length ? own[index] : all[index], query)
    )
    // A swap that is ready to match comes first.
    .sort((a, b) => Number(ready(b)) - Number(ready(a)) || a.localeCompare(b))
  const clashesOf = (index: string) =>
    showNotes ? clashesWith(all[index], plan, seasonIndexes, code) : []

  // One group for each time, in the order of the week.
  const mine = held ? times.get(held) : undefined
  const starts = (index: string) => {
    const [first] = own[index]
    return first ? `${first.day || 9} ${first.time}` : ""
  }
  const groups = [...new Set(indexes.map((index) => times.get(index)!))]
    .map((time) => {
      const hits = indexes.filter((index) => times.get(index) === time)
      const members = sameTime(times, hits[0]).filter((i) => open.includes(i))
      return { time, hits, members }
    })
    .sort(
      (a, b) =>
        Number(a.time === mine) - Number(b.time === mine) ||
        Number(b.members.some(ready)) - Number(a.members.some(ready)) ||
        starts(a.hits[0]).localeCompare(starts(b.hits[0]))
    )
  // With one index at each time, a time says no more than its index.
  const grouped =
    !!picking &&
    new Set(open.map((index) => times.get(index))).size < open.length

  const option = (index: string) => {
    const clashes = clashText([index], clashesOf)
    const have = offers.get(index)?.count ?? 0
    const place = picking?.placed.get(index)
    const note =
      clashes || have > 0 || place ? (
        <>
          {clashes && <p className="text-destructive">{clashes}</p>}
          {ready(index) ? (
            <p className="text-success">{READY_NOTE}</p>
          ) : (
            have > 0 && (
              <p className="text-muted-foreground">
                {have === 1 ? "1 student has" : `${have} students have`} this
              </p>
            )
          )}
          {place && (
            <p className="text-muted-foreground">
              In your {place} choice. Pick it to rank it by itself.
            </p>
          )}
        </>
      ) : undefined
    return (
      <CommandItem
        key={index}
        value={index}
        onSelect={() => onPick(index)}
        className="hover:bg-accent rounded-none border-b transition-colors last:border-b-0">
        <IndexOption
          indexKey={index}
          slots={mergeVenues(all[index])}
          hasCommonLecture={hasCommonLecture}
          active={index === value}
          counts={vacancies?.indexes[index]}
          reserveVacancy
          note={note}
        />
      </CommandItem>
    )
  }

  /** The row that picks every index at a time which is not picked yet. */
  const timeOption = (time: string, members: string[], rest: string[]) => {
    const counts = members.flatMap((i) => vacancies?.indexes[i] ?? [])
    const left = members.reduce(
      (sum, i) => sum + (vacancies?.indexes[i]?.[0] ?? 0),
      0
    )
    const clashes = clashText(members, clashesOf)
    const full = !!picking && rest.length > picking.room
    // Named by themselves or held, so this is only the others.
    const other = sameTime(times, members[0]).length > rest.length
    return (
      <CommandItem
        value={`any ${time}`}
        disabled={!rest.length || full}
        onSelect={() => picking?.onPick(rest)}
        className="hover:bg-accent min-w-0 flex-1 rounded-none py-2.5 pl-3 transition-colors">
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            Any {other && rest.length > 0 && "other "}
            {time || "index"}
          </p>
          <div className="text-xs">
            <p className="text-muted-foreground">
              {rest.length || members.length}{" "}
              {(rest.length || members.length) === 1 ? "index" : "indexes"}
              {counts.length > 0 && (
                <>
                  {", "}
                  <span className={VACANCY_TONE_CLASS[vacancyTone([left, 0])]}>
                    {vacancyLabel([left, 0]).toLowerCase()}
                  </span>
                </>
              )}
              {time === mine && ", same time as yours"}
            </p>
            {clashes && <p className="text-destructive">{clashes}</p>}
            {rest.some(ready) && <p className="text-success">{READY_NOTE}</p>}
            {!rest.length && (
              <p className="text-muted-foreground">
                In your {picking?.placed.get(members[0])} choice
              </p>
            )}
            {full && (
              <p className="text-muted-foreground">
                More indexes than your request has room for
              </p>
            )}
          </div>
        </div>
        {rest.length > 0 && !full && <Plus />}
      </CommandItem>
    )
  }

  return (
    <Command
      shouldFilter={false}
      // As tall as the timetable's list, within the room there is.
      className="max-h-[min(32rem,var(--radix-popover-content-available-height))]">
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={
          picking ? "Search time or index" : "Search index, day or time"
        }
      />
      <IndexListHeader
        lectures={lectures}
        vacanciesAt={vacancies?.at}
        reserveVacancy
        columns={indexes.length > 0 && !grouped}
      />
      <CommandList className="max-h-none min-h-0 flex-1">
        <CommandEmpty>No indexes found</CommandEmpty>
        {grouped
          ? groups.map(({ time, hits, members }) => {
              if (members.length < 2) return option(members[0])
              const rest = members.filter((i) => !picking.placed.has(i))
              const listed =
                opened.includes(time) || hits.length < members.length
              return (
                <div key={time} className="border-b last:border-b-0">
                  <div className="flex items-stretch">
                    {timeOption(time, members, rest)}
                    <CommandItem
                      value={`${time} indexes`}
                      aria-label={`${listed ? "Hide" : "Show"} the indexes at ${time || "this time"}`}
                      aria-expanded={listed}
                      disabled={hits.length < members.length}
                      onSelect={() =>
                        setOpened((last) =>
                          last.includes(time)
                            ? last.filter((other) => other !== time)
                            : [...last, time]
                        )
                      }
                      className="hover:bg-accent shrink-0 rounded-none border-l px-3 transition-colors">
                      <ChevronDown
                        className={cn(
                          "transition-transform",
                          listed && "rotate-180"
                        )}
                      />
                    </CommandItem>
                  </div>
                  {listed && (
                    <div className="bg-muted/50 border-t pl-3">
                      {hits.map(option)}
                    </div>
                  )}
                </div>
              )
            })
          : indexes.map(option)}
      </CommandList>
    </Command>
  )
}

/**
 * Picks one of a module's indexes, or a time, showing its classes and
 * vacancies.
 */
const IndexPicker = ({
  code,
  value,
  semester,
  seasonIndexes,
  label,
  placeholder = "Choose index",
  exclude = [],
  held,
  showNotes = false,
  times,
  onChange
}: {
  code: string
  value: string
  semester: string
  seasonIndexes: SeasonIndexes
  label: string
  placeholder?: string
  /** Indexes already used elsewhere in the form. */
  exclude?: string[]
  /** The index they give, so those who want it come first. */
  held?: string
  /** Clashes and how many offer each index, for the wanted picker. */
  showNotes?: boolean
  /** Offers whole times too, for the wanted picker. */
  times?: TimePicking
  onChange: (index: string) => void
}) => {
  return (
    <Picker
      label={label}
      value={value}
      disabled={!code}
      shown={
        <>
          <span className="truncate">{value || placeholder}</span>
          {value && (
            <IndexVacancy code={code} index={value} semester={semester} />
          )}
        </>
      }>
      {(close) => (
        <Results
          {...{
            code,
            value,
            semester,
            seasonIndexes,
            exclude,
            held,
            showNotes
          }}
          times={
            times && {
              ...times,
              onPick: (indexes) => {
                times.onPick(indexes)
                close()
              }
            }
          }
          onPick={(index) => {
            onChange(index)
            close()
          }}
        />
      )}
    </Picker>
  )
}

export default IndexPicker
