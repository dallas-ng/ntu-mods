"use client"

import { useState } from "react"

import type { SeasonIndexes } from "@/hooks/use-season-indexes"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { commonLectures, mergeVenues } from "@/lib/common-lecture"
import { DAY_MAP } from "@/lib/module-constants"
import { clashesWith } from "@/lib/swap/clashes"
import { useBoundState } from "@/state/bound.state"
import { CURRENT_SEMESTER_CODE } from "@/state/timetable.state"
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from "@/components/ui/command"
import { IndexOption } from "@/components/timetable/index-option"

import { Picker } from "./form-parts"
import { IndexVacancy } from "./index-vacancy"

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
  showNotes,
  onPick
}: {
  code: string
  value: string
  semester: string
  seasonIndexes: SeasonIndexes
  exclude: string[]
  showNotes?: boolean
  onPick: (index: string) => void
}) => {
  const [query, setQuery] = useState("")
  const vacancies = useCourseVacancies(code, semester)
  const { board } = useSwapBoard()
  const timetable = useBoundState((s) => s.timetables[s.timetableIndex])
  const planSemester = useBoundState((s) => s.planSemesters?.[s.timetableIndex])
  const plan =
    !planSemester || planSemester === CURRENT_SEMESTER_CODE
      ? (timetable ?? {})
      : {}
  const hasCommonLecture = commonLectures(seasonIndexes[code] ?? {}).length > 0
  const q = query.trim().toLowerCase()
  const indexes = Object.entries(seasonIndexes[code] ?? {})
    .filter(
      ([index, classes]) =>
        !exclude.includes(index) && matches(index, classes, q)
    )
    .sort(([a], [b]) => a.localeCompare(b))

  return (
    <Command shouldFilter={false}>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search index, day or time"
      />
      {hasCommonLecture && (
        <p className="text-muted-foreground border-b px-3 py-1.5 text-xs">
          The lecture is the same for every index.
        </p>
      )}
      <CommandList>
        <CommandEmpty>No indexes found</CommandEmpty>
        {indexes.map(([index, classes]) => {
          const clashes = showNotes
            ? clashesWith(classes, plan, seasonIndexes, code)
            : []
          const have =
            (showNotes &&
              board?.offers?.find(
                (offer) => offer.code === code && offer.index === index
              )?.count) ||
            0
          const note =
            clashes.length || have > 0 ? (
              <>
                {clashes.length > 0 && (
                  <p className="text-destructive">
                    Clashes with {clashes.join(", ")}
                  </p>
                )}
                {have > 0 && (
                  <p className="text-muted-foreground">{have} have this</p>
                )}
              </>
            ) : undefined
          return (
            <CommandItem
              key={index}
              value={index}
              onSelect={() => onPick(index)}
              className="hover:bg-accent transition-colors">
              <IndexOption
                indexKey={index}
                slots={mergeVenues(classes)}
                hasCommonLecture={hasCommonLecture}
                active={index === value}
                counts={vacancies?.indexes[index]}
                reserveVacancy={!!vacancies}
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
          {...{ code, value, semester, seasonIndexes, exclude, showNotes }}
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
