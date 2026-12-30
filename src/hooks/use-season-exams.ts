"use client"

import type { SeasonExams } from "@/types/data"
import { examsFile } from "@/lib/data-files"
import { semKey } from "@/lib/semester-terms"

import { useDataFile } from "./use-data-file"

const NONE: SeasonExams = {}

/** Every course's exam in a semester, empty until loaded or on failure. */
export function useSeasonExams(year: string, semester: string) {
  const { data, isLoading } = useDataFile(examsFile, semKey(year, semester))
  return { exams: data ?? NONE, isLoading }
}
