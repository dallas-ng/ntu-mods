"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"

import { useModuleSearchApi } from "@/hooks/use-module-search-api"
import type { SeasonIndexes } from "@/hooks/use-season-indexes"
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

const Results = ({
  seasonIndexes,
  onPick
}: {
  seasonIndexes: SeasonIndexes
  onPick: (code: string) => void
}) => {
  const [query, setQuery] = useState("")
  const { results, isLoading } = useModuleSearchApi(query, 150)
  const modules = results.filter((module) => seasonIndexes[module.code])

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
  onChange
}: {
  value: string
  seasonIndexes: SeasonIndexes
  label: string
  onChange: (code: string) => void
}) => {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full justify-between sm:w-44"
          aria-label={value ? `${label}: ${value}` : label}>
          {value || "Choose module"}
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
        />
      </PopoverContent>
    </Popover>
  )
}

export default ModulePicker
