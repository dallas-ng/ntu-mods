"use client"

import { useState } from "react"
import { useBoundState } from "@/state/bound.state"

import { useAllModules } from "@/hooks/use-all-modules"
import { useModuleSearchApi } from "@/hooks/use-module-search-api"
import type { SeasonIndexes } from "@/hooks/use-season-indexes"
import type { IndexRef } from "@/lib/swap/types"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from "@/components/ui/command"
import { Picker } from "./form-parts"
import { ModuleTitle } from "./index-row"

const ModuleItem = ({
  code,
  title,
  index,
  onPick
}: {
  code: string
  title?: string
  index?: string
  onPick: () => void
}) => (
  <CommandItem value={index ? `${code}:${index}` : code} onSelect={onPick}>
    <span className="w-16 shrink-0 font-medium">{code}</span>
    <span className="text-muted-foreground min-w-0 flex-1 truncate">
      {title}
    </span>
    {index && (
      <span className="text-muted-foreground tabular-nums">{index}</span>
    )}
  </CommandItem>
)

const Results = ({
  seasonIndexes,
  onPick,
  onPickIndex
}: {
  seasonIndexes: SeasonIndexes
  onPick: (code: string) => void
  onPickIndex: (ref: IndexRef) => void
}) => {
  const [query, setQuery] = useState("")
  const { results, isLoading } = useModuleSearchApi(query, 150)
  const modules = results.filter((module) => seasonIndexes[module.code])
  const timetable = useBoundState((s) => s.timetables[s.timetableIndex])
  const planned = Object.entries(timetable ?? {}).filter(
    ([code, index]) => seasonIndexes[code]?.[index]
  )

  // The rest of what Browse lists under "Swaps for you".
  const watched = useBoundState((s) => s.watchedModules)
  const saved = watched.filter(
    (code) => seasonIndexes[code] && !planned.some(([other]) => other === code)
  )

  const { modules: all } = useAllModules()
  const titleOf = (code: string) => all.find((m) => m.code === code)?.title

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
        {!query && planned.length > 0 && (
          <CommandGroup heading="In your timetable">
            {planned.map(([code, index]) => (
              <ModuleItem
                key={code}
                {...{ code, index }}
                title={titleOf(code)}
                onPick={() => onPickIndex({ code, index })}
              />
            ))}
          </CommandGroup>
        )}
        {!query && saved.length > 0 && (
          <CommandGroup heading="Watched">
            {saved.map((code) => (
              <ModuleItem
                key={code}
                code={code}
                title={titleOf(code)}
                onPick={() => onPick(code)}
              />
            ))}
          </CommandGroup>
        )}
        {modules.map(({ code, title }) => (
          <ModuleItem
            key={code}
            {...{ code, title }}
            onPick={() => onPick(code)}
          />
        ))}
      </CommandList>
    </Command>
  )
}

/** Picks a module that has indexes this semester. */
const ModulePicker = ({
  value,
  seasonIndexes,
  onChange,
  onPickIndex
}: {
  value: string
  seasonIndexes: SeasonIndexes
  onChange: (code: string) => void
  /** Also offers the current plan's indexes, filling both at once. */
  onPickIndex: (ref: IndexRef) => void
}) => {
  return (
    <Picker
      label="Module"
      value={value}
      shown={
        <span className="truncate">
          {value ? (
            <>
              {value} <ModuleTitle code={value} />
            </>
          ) : (
            "Choose module"
          )}
        </span>
      }>
      {(close) => (
        <Results
          seasonIndexes={seasonIndexes}
          onPick={(code) => {
            onChange(code)
            close()
          }}
          onPickIndex={(ref) => {
            onPickIndex(ref)
            close()
          }}
        />
      )}
    </Picker>
  )
}

export default ModulePicker
