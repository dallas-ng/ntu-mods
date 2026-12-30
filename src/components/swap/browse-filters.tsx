"use client"

import type { BoardFilters } from "@/lib/swap/board-view"
import { FilterChip } from "@/components/mods/mods-filter-chips"
import {
  FacetOptions,
  FACULTY_OPTIONS,
  LEVEL_OPTIONS,
  summarise,
  type FacetKey
} from "@/components/mods/mods-filter-shared"

/** The Mods page's level and school filters, for the modules on the board. */
const BrowseFilters = ({
  filters,
  present,
  countOption,
  onFacet
}: {
  filters: BoardFilters
  /** Levels and schools that some module on the board has. */
  present: { moduleLevel: Set<string>; moduleFaculty: Set<string> }
  countOption: (key: FacetKey, value: string) => number
  onFacet: (param: "level" | "school", next: string[]) => void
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

  return facets.map(({ key, param, label, options, selected }) => {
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
  })
}

export default BrowseFilters
