"use client"

import { useCallback, useEffect, useState, useSyncExternalStore } from "react"

import type { DataFile } from "@/lib/data-file"

/**
 * A published data file (lib/data-files.ts), fetched the first time a component
 * asks for it and shared by the rest. `enabled` false never fetches, but still
 * returns the data if it is already on the page. A failed file is tried again
 * by the next component that asks for it.
 */
export function useDataFile<T>(file: DataFile<T>, key = "", enabled = true) {
  const subscribe = useCallback(
    (listener: () => void) =>
      enabled ? file.subscribe(key, listener) : () => {},
    [file, key, enabled]
  )
  const data = useSyncExternalStore(
    subscribe,
    () => file.peek(key),
    () => undefined
  )
  const [failedKey, setFailedKey] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    let live = true
    file.load(key).catch(() => live && setFailedKey(key))
    return () => {
      live = false
      setFailedKey(null)
    }
  }, [file, key, enabled])

  const failed = data === undefined && failedKey === key
  return { data, failed, isLoading: enabled && data === undefined && !failed }
}
