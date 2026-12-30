"use client"

import { useMemo } from "react"

import { searchModules } from "@/lib/module-search"

import { useAllModules } from "./use-all-modules"
import { useDebounce } from "./use-debounce"

const MAX_RESULTS = 50

export const useModuleSearchApi = (
  query: string = "",
  debounceMs: number = 300,
  keep?: (code: string) => boolean
) => {
  const { modules, isLoading } = useAllModules()
  const debouncedQuery = useDebounce(query, debounceMs)

  const results = useMemo(() => {
    const currentModules = modules.filter((m) => m.isCurrentSemester)
    const found = searchModules(currentModules, debouncedQuery).results
    const kept = keep ? found.filter((m) => keep(m.code)) : found
    return kept.slice(0, MAX_RESULTS)
  }, [modules, debouncedQuery, keep])

  return { results, isLoading, error: null }
}
