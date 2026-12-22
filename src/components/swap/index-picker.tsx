"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"

import type { SeasonIndexes } from "@/hooks/use-season-indexes"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { commonLectures, mergeVenues } from "@/lib/common-lecture"
import { DAY_MAP } from "@/lib/module-constants"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from "@/components/ui/popover"
import { IndexOption } from "@/components/timetable/index-option"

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
        {indexes.map(([index, classes]) => (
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
            />
          </CommandItem>
        ))}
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
  prefix,
  exclude = [],
  onChange
}: {
  code: string
  value: string
  semester: string
  seasonIndexes: SeasonIndexes
  label: string
  placeholder?: string
  /** Before the number, such as its rank. */
  prefix?: string
  /** Indexes already used elsewhere in the form. */
  exclude?: string[]
  onChange: (index: string) => void
}) => {
  const [open, setOpen] = useState(false)
  return (
    // Modal, so its list scrolls inside the dialog.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full min-w-0 justify-between"
          disabled={!code}
          aria-label={value ? `${label}: ${value}` : label}>
          <span className="flex min-w-0 items-center gap-2">
            {prefix && (
              <span className="text-muted-foreground font-normal">
                {prefix}
              </span>
            )}
            <span className="truncate">{value || placeholder}</span>
            {value && (
              <IndexVacancy code={code} index={value} semester={semester} />
            )}
          </span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 max-w-[90vw] p-0">
        <Results
          code={code}
          value={value}
          semester={semester}
          seasonIndexes={seasonIndexes}
          exclude={exclude}
          onPick={(index) => {
            onChange(index)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export default IndexPicker
