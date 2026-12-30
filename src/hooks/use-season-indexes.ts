"use client"

import type { SeasonIndexes } from "@/types/data"
import { indexesFile } from "@/lib/data-files"
import { parseSem, semKey } from "@/lib/semester-terms"

import { useDataFile } from "./use-data-file"

const NONE: SeasonIndexes = {}

/** Every course's classes in a semester, empty until loaded or on failure. */
export function useSeasonIndexes(
  year: string,
  semester: string,
  enabled = true
) {
  const key = semKey(year, semester)
  const { data, isLoading } = useDataFile(indexesFile, key, enabled)
  return { indexes: data ?? NONE, isLoading }
}

/** The same, for a semester written "2026_2". */
export function useSemIndexes(sem: string, enabled = true) {
  const { year, semester } = parseSem(sem)
  return useSeasonIndexes(year, semester, enabled)
}
