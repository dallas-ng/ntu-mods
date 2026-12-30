"use client"

import { useState } from "react"

import { useCurrentPlan } from "@/hooks/use-current-plan"
import type { SeasonIndexes } from "@/hooks/use-season-indexes"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { commonLectures, mergeVenues } from "@/lib/common-lecture"
import { DAY_MAP } from "@/lib/module-constants"
import { heldWant } from "@/lib/swap/board-view"
import { clashesWith } from "@/lib/swap/clashes"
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
import { IndexVacancy } from "./index-vacancy"

export const READY_NOTE = "Someone has this and wants yours."

const matches = (index: string, classes: Index[], query: string) =>
  [
    index,
    ...classes.flatMap((c) => [
      (DAY_MAP as Record<number, string>)[c.day],
      c.time,
      c.group,
      c.venue
    ])
  ].some((text) => text?.toLowerCase().includes(query))

const Results = ({
  code,
  value,
  semester,
  seasonIndexes,
  exclude,
  held,
  showNotes,
  onPick
}: {
  code: string
  value: string
  semester: string
  seasonIndexes: SeasonIndexes
  exclude: string[]
  held?: string
  showNotes?: boolean
  onPick: (index: string) => void
}) => {
  const [query, setQuery] = useState("")
  const vacancies = useCourseVacancies(code, semester)
  const { board } = useSwapBoard()
  const plan = useCurrentPlan()
  const lectures = commonLectures(seasonIndexes[code] ?? {})
  const hasCommonLecture = lectures.length > 0
  const q = query.trim().toLowerCase()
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
  const indexes = Object.entries(seasonIndexes[code] ?? {})
    .filter(
      ([index, classes]) =>
        !exclude.includes(index) && matches(index, classes, q)
    )
    // A swap that is ready to match comes first.
    .sort(
      ([a], [b]) => Number(ready(b)) - Number(ready(a)) || a.localeCompare(b)
    )

  return (
    <Command
      shouldFilter={false}
      // As tall as the timetable's list, within the room there is.
      className="max-h-[min(32rem,var(--radix-popover-content-available-height))]">
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search index, day or time"
      />
      <IndexListHeader
        lectures={lectures}
        vacanciesAt={vacancies?.at}
        reserveVacancy
        columns={indexes.length > 0}
      />
      <CommandList className="max-h-none min-h-0 flex-1">
        <CommandEmpty>No indexes found</CommandEmpty>
        {indexes.map(([index, classes]) => {
          const clashes = showNotes
            ? clashesWith(classes, plan, seasonIndexes, code)
            : []
          const have = offers.get(index)?.count ?? 0
          const note =
            clashes.length || have > 0 ? (
              <>
                {clashes.length > 0 && (
                  <p className="text-destructive">
                    Clashes with {clashes.join(", ")}
                  </p>
                )}
                {ready(index) ? (
                  <p className="text-success">{READY_NOTE}</p>
                ) : (
                  have > 0 && (
                    <p className="text-muted-foreground">
                      {have === 1 ? "1 student has" : `${have} students have`}{" "}
                      this
                    </p>
                  )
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
                slots={mergeVenues(classes)}
                hasCommonLecture={hasCommonLecture}
                active={index === value}
                counts={vacancies?.indexes[index]}
                reserveVacancy
                note={note}
              />
            </CommandItem>
          )
        })}
      </CommandList>
    </Command>
  )
}

/** Picks one of a module's indexes, showing its classes and vacancies. */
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
