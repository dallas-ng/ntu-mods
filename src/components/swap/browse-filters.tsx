"use client"

import type { BoardFilters, Preset } from "@/lib/swap/board-view"
import { Button } from "@/components/ui/button"
import { FilterChip } from "@/components/mods/mods-filter-chips"
import {
  DaysPicker,
  FacetOptions,
  FACULTY_OPTIONS,
  FilterToggle,
  LEVEL_OPTIONS,
  summarise,
  summariseDays,
  type FacetKey
} from "@/components/mods/mods-filter-shared"

const PRESET_LABELS: Record<Preset, string> = {
  mine: "Wants my index",
  modules: "My modules",
  watching: "Watching",
  cross: "Different modules",
  taken: "Recently swapped"
}

/** One scrolling line on phones, wrapping from md. */
export const FILTER_ROW =
  "-mx-1 flex [scrollbar-width:none] gap-2 overflow-x-auto px-1 py-0.5 md:flex-wrap [&::-webkit-scrollbar]:hidden"

const BrowseFilters = ({
  filters,
  presets,
  present,
  countOption,
  onPreset,
  onFacet,
  onClearAll
}: {
  filters: BoardFilters
  presets: Preset[]
  /** Levels and schools that some module on the board has. */
  present: { moduleLevel: Set<string>; moduleFaculty: Set<string> }
  countOption: (key: FacetKey, value: string) => number
  onPreset: (next: Preset | null) => void
  onFacet: (param: "level" | "school" | "day", next: string[]) => void
  /** Undefined when nothing is filtered. */
  onClearAll?: () => void
}) => {
  const facets = [
    {
      key: "moduleLevel",
      param: "level",
      label: "Level",
      options: LEVEL_OPTIONS,
      selected: filters.levels
    },
    {
      key: "moduleFaculty",
      param: "school",
      label: "School",
      options: FACULTY_OPTIONS,
      selected: filters.schools
    }
  ] as const

  return (
    <div className={FILTER_ROW}>
      {presets.map((preset) => (
        <FilterToggle
          key={preset}
          pressed={filters.show === preset}
          onClick={() => onPreset(filters.show === preset ? null : preset)}>
          {PRESET_LABELS[preset]}
        </FilterToggle>
      ))}
      {facets.map(({ key, param, label, options, selected }) => {
        const shown = options.filter(
          (o) => present[key].has(o.value) || selected.includes(o.value)
        )
        const summary = summarise(key, selected, shown)
        return (
          <FilterChip
            key={key}
            label={summary ? `${label}: ${summary}` : label}
            active={selected.length > 0}>
            <FacetOptions
              facet={key}
              options={shown}
              selected={selected}
              countOption={countOption}
              onChange={(next) => onFacet(param, next)}
            />
          </FilterChip>
        )
      })}
      <FilterChip
        wide
        label={
          filters.days.length > 0
            ? `Days: ${summariseDays(filters.days)}`
            : "Days"
        }
        active={filters.days.length > 0}>
        <DaysPicker
          days={filters.days}
          onChange={(next) => onFacet("day", next.map(String))}
          hint="Indexes with tutorials and labs only on these days. Shared lectures are ignored."
        />
      </FilterChip>
      {onClearAll && (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground h-8 shrink-0 rounded-full px-3"
          onClick={onClearAll}>
          Clear all
        </Button>
      )}
    </div>
  )
}

export default BrowseFilters
