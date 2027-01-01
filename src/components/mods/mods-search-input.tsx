"use client"

import { useEffect, useRef, useState } from "react"

import { track } from "@/lib/analytics"
import type { SearchMatch } from "@/lib/module-search"
import { cn } from "@/lib/utils"
import { useDebounce } from "@/hooks/use-debounce"
import { useModsSearchParams } from "@/hooks/use-mods-search-params"
import { SearchField } from "@/components/ui/search-field"

export function useFocusOnSlash(
  inputRef: React.RefObject<HTMLInputElement | null>
) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey) return
      const active = document.activeElement
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement
      )
        return
      e.preventDefault()
      inputRef.current?.focus()
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [inputRef])
}

const ModsSearchInput = ({
  paramsValue,
  resultCount,
  matchedBy,
  resultsReady
}: {
  paramsValue: string
  /** Results for the term the URL currently holds. */
  resultCount: number
  /** How most of those results matched, or "none". */
  matchedBy: SearchMatch | "none"
  /** False while the modules or the description index are still loading. */
  resultsReady: boolean
}) => {
  const { value, setValue } = useModsSearchParams(paramsValue, "searchTerm")
  const [currSearchTerm, setCurrSearchTerm] = useState<string>(paramsValue)
  const dbSearchTerm = useDebounce(currSearchTerm, 300)
  const trackedSearchTerm = useDebounce(currSearchTerm, 1000)
  const inputRef = useRef<HTMLInputElement>(null)
  const trackedTerm = useRef<string | null>(null)
  // The last term this input sent to the URL. Params matching it are our own
  // echo, so they must not overwrite what the user is still typing.
  const pushedTerm = useRef(paramsValue)

  useEffect(() => {
    pushedTerm.current = dbSearchTerm
    setValue(dbSearchTerm)
  }, [dbSearchTerm, setValue])

  // One event per tracked term (1000ms pause), once its results are known:
  // `value` is the URL term, so waiting for it to equal the tracked term means
  // the count and match type belong to what was typed. Tracking uses its own
  // slower debounce so the URL/UI search stays at 300ms.
  useEffect(() => {
    if (!trackedSearchTerm) {
      trackedTerm.current = null
      return
    }
    if (value !== trackedSearchTerm || !resultsReady) return
    if (trackedTerm.current === trackedSearchTerm) return
    trackedTerm.current = trackedSearchTerm
    track("mod_searched", {
      search_term: trackedSearchTerm,
      result_count: resultCount,
      matched_by: matchedBy
    })
  }, [trackedSearchTerm, value, resultsReady, resultCount, matchedBy])

  // URL changes from Back/Forward or clearing filters update the input even
  // while it is focused, unless they are just the echo of our own debounced push.
  useEffect(() => {
    if (paramsValue === pushedTerm.current) return
    pushedTerm.current = paramsValue
    setCurrSearchTerm(paramsValue)
  }, [paramsValue])

  useFocusOnSlash(inputRef)

  return (
    <SearchField
      ref={inputRef}
      wrapperClassName="min-w-0 flex-1"
      className={cn(value.length > 0 && "ring-ring rounded-md ring-1")}
      name="searchTerm"
      autoComplete="off"
      aria-label="Search modules"
      placeholder="Search by code, title or topic…"
      value={currSearchTerm}
      onChange={(e) => setCurrSearchTerm(e.target.value)}
    />
  )
}

export default ModsSearchInput
