"use client"

import type { SearchDescriptions } from "@/types/data"
import { searchFile } from "@/lib/data-files"
import { CODE_QUERY_RE } from "@/lib/module-search"
import { CURRENT_SEM } from "@/lib/semester-terms"

import { useDataFile } from "./use-data-file"

const NONE: SearchDescriptions = {}

/**
 * True when a term needs descriptions: not a code, and longer than the three
 * characters below which `searchModules` reads titles only.
 */
export function needsSearchIndex(term: string): boolean {
  const trimmed = term.trim()
  if (CODE_QUERY_RE.test(trimmed)) return false
  return trimmed.replace(/\s+/g, "").length > 3
}

/**
 * Descriptions for the current semester, fetched the first time a word (not a
 * code) is searched and shared by every caller after that. `undefined` until
 * the file has loaded, and empty if it failed: search still works over titles
 * and codes.
 */
export function useSearchIndex(term: string): SearchDescriptions | undefined {
  const { data, failed } = useDataFile(
    searchFile,
    CURRENT_SEM,
    needsSearchIndex(term)
  )
  return data ?? (failed ? NONE : undefined)
}
