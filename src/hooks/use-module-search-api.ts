"use client"

import { useMemo } from "react"

import { searchModules } from "@/lib/module-search"

import { useAllModules } from "./use-all-modules"
import { useDebounce } from "./use-debounce"
import { useSearchIndex } from "./use-search-index"

const MAX_RESULTS = 50

/** The current semester's modules that match, ranked as /mods ranks them. */
export const useModuleSearchApi = (
  query: string = "",
  debounceMs: number = 300
) => {
  const { modules, isLoading } = useAllModules()
  const debouncedQuery = useDebounce(query, debounceMs)
  const descriptions = useSearchIndex(debouncedQuery)

  const results = useMemo(
    () =>
      searchModules(
        modules.filter((m) => m.isCurrentSemester),
        debouncedQuery,
        descriptions
      ).results.slice(0, MAX_RESULTS),
    [modules, debouncedQuery, descriptions]
  )

  return { results, isLoading, error: null }
}
