"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { useBoundState } from "@/state/bound.state"

import { useModuleSearchApi } from "@/hooks/use-module-search-api"
import type { SeasonIndexes } from "@/hooks/use-season-indexes"
import type { IndexRef } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from "@/components/ui/popover"

const Results = ({
  seasonIndexes,
  onPick,
  onPickIndex
}: {
  seasonIndexes: SeasonIndexes
  onPick: (code: string) => void
  onPickIndex?: (ref: IndexRef) => void
}) => {
  const [query, setQuery] = useState("")
  const { results, isLoading } = useModuleSearchApi(query, 150)
  const modules = results.filter((module) => seasonIndexes[module.code])
  const timetable = useBoundState((s) => s.timetables[s.timetableIndex])
  const planned = Object.entries(timetable ?? {}).filter(
    ([code, index]) => seasonIndexes[code]?.[index]
  )

  return (
    <Command shouldFilter={false}>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search code or title"
      />
      <CommandList>
        <CommandEmpty>
          {isLoading
            ? "Loading modules"
            : query
              ? "No modules found"
              : "Type a module code or title"}
        </CommandEmpty>
        {onPickIndex && !query && planned.length > 0 && (
          <CommandGroup heading="In your timetable">
            {planned.map(([code, index]) => (
              <CommandItem
                key={code}
                value={`${code}:${index}`}
                onSelect={() => onPickIndex({ code, index })}>
                <span className="font-medium">{code}</span>
                <span className="text-muted-foreground tabular-nums">
                  {index}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {modules.map((module) => (
          <CommandItem
            key={module.code}
            value={module.code}
            onSelect={() => onPick(module.code)}>
            <span className="font-medium">{module.code}</span>
            <span className="text-muted-foreground truncate">
              {module.title}
            </span>
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  )
}

/** Picks a module that has indexes this semester. */
const ModulePicker = ({
  value,
  seasonIndexes,
  label,
  onChange,
  onPickIndex
}: {
  value: string
  seasonIndexes: SeasonIndexes
  label: string
  onChange: (code: string) => void
  /** Also offers the current plan's indexes, filling both at once. */
  onPickIndex?: (ref: IndexRef) => void
}) => {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full min-w-0 justify-between"
          aria-label={value ? `${label}: ${value}` : label}>
          <span className="truncate">{value || "Choose module"}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[90vw] p-0">
        <Results
          seasonIndexes={seasonIndexes}
          onPick={(code) => {
            onChange(code)
            setOpen(false)
          }}
          onPickIndex={
            onPickIndex &&
            ((ref) => {
              onPickIndex(ref)
              setOpen(false)
            })
          }
        />
      </PopoverContent>
    </Popover>
  )
}

export default ModulePicker
