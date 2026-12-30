"use client"

import { useMemo } from "react"

import { searchModules } from "@/lib/module-search"

import { useAllModules } from "./use-all-modules"
import { useDebounce } from "./use-debounce"

const MAX_RESULTS = 50

export const useModuleSearchApi = (
  query: string = "",
  debounceMs: number = 300
) => {
  const { modules, isLoading } = useAllModules()
  const debouncedQuery = useDebounce(query, debounceMs)

  const results = useMemo(() => {
    const currentModules = modules.filter((m) => m.isCurrentSemester)
    return searchModules(currentModules, debouncedQuery).results.slice(
      0,
      MAX_RESULTS
    )
  }, [modules, debouncedQuery])

  return { results, isLoading, error: null }
}
