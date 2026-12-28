/**
 * One published data file, or one per key (a semester): fetched once, held
 * once, and shared by every component and WebMCP tool on the page. Each file
 * the browser reads is listed in data-files.ts.
 */
import { reportError } from "@/lib/analytics"
import { fetchCachedJson } from "@/lib/data-cache"

interface Options<T, File> {
  /** Name the failure is reported under. */
  errorName: string
  /** What the report says about the key, such as its year and semester. */
  errorDetails?: (key: string) => Record<string, string>
  url: (key: string) => string
  /** Takes the useful part out of the file. Left out, the file is the data. */
  read?: (file: File) => T
  /** The data when the file does not exist. Left out, a 404 is an error. */
  missing?: T
}

export interface DataFile<T> {
  /** The data if it has loaded, without asking for it. */
  peek: (key?: string) => T | undefined
  /** Rejects when the file cannot be read, and the next call tries again. */
  load: (key?: string) => Promise<T>
  /** Calls back when the data arrives, or when a newer copy replaces it. */
  subscribe: (key: string, listener: () => void) => () => void
}

export function dataFile<T, File = T>({
  errorName,
  errorDetails,
  url,
  read = (file) => file as unknown as T,
  missing
}: Options<T, File>): DataFile<T> {
  const loaded = new Map<string, T>()
  const pending = new Map<string, Promise<T>>()
  const listeners = new Map<string, Set<() => void>>()

  const publish = (key: string, data: T) => {
    loaded.set(key, data)
    for (const listener of listeners.get(key) ?? []) listener()
  }

  const request = async (key: string): Promise<T> => {
    try {
      const file = await fetchCachedJson<File>(url(key), {
        allow404: missing !== undefined,
        onUpdate: (fresh) => publish(key, read(fresh))
      })
      const data = file === null ? missing : read(file)
      if (data === undefined) throw new Error(`${url(key)} is empty`)
      publish(key, data)
      return data
    } catch (error) {
      reportError(errorName, error, errorDetails?.(key))
      throw error
    } finally {
      pending.delete(key)
    }
  }

  return {
    peek: (key = "") => loaded.get(key),
    load: (key = "") => {
      const data = loaded.get(key)
      if (data !== undefined) return Promise.resolve(data)
      let promise = pending.get(key)
      if (!promise) pending.set(key, (promise = request(key)))
      return promise
    },
    subscribe: (key, listener) => {
      const subscribers = listeners.get(key) ?? new Set()
      listeners.set(key, subscribers.add(listener))
      return () => {
        subscribers.delete(listener)
        if (subscribers.size === 0) listeners.delete(key)
      }
    }
  }
}
