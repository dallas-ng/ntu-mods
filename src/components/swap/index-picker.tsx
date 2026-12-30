"use client"

import { useState } from "react"

import type { SeasonIndexes } from "@/types/data"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { commonLectures, mergeVenues } from "@/lib/common-lectures"
import { ownSessions } from "@/lib/own-sessions"
import { searchIndex } from "@/lib/swap/choices"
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

const Results = ({
  code,
  value,
  semester,
  seasonIndexes,
  exclude,
  onPick
}: {
  code: string
  value: string
  semester: string
  seasonIndexes: SeasonIndexes
  exclude: string[]
  onPick: (index: string) => void
}) => {
  const [query, setQuery] = useState("")
  const vacancies = useCourseVacancies(code, semester)
  const lectures = commonLectures(seasonIndexes[code] ?? {})
  const hasCommonLecture = lectures.length > 0
  const all = seasonIndexes[code] ?? {}
  const own = ownSessions(all)
  const indexes = Object.keys(all)
    // By the classes that differ, so a shared lecture does not match them all.
    .filter(
      (index) =>
        !exclude.includes(index) &&
        searchIndex(index, own[index].length ? own[index] : all[index], query)
    )
    .sort()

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
        {indexes.map((index) => {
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
            exclude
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
