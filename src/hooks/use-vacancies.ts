"use client"

import { useEffect, useSyncExternalStore } from "react"

import { reportError } from "@/lib/analytics"
import type { CourseVacancies, VacancyFeed } from "@/lib/vacancy/feed"
import { msUntilVacancyOpen, ntuVacancyPageOpen } from "@/lib/vacancy/schedule"

const isHidden = () => typeof document !== "undefined" && document.hidden

/**
 * When the sweep is off, or the first request failed, still check hourly: the
 * edge serves the feed from cache, and a tab left open then notices
 * registration starting or the feed recovering.
 */
const FALLBACK_INTERVAL_MINUTES = 60

const intervalOf = (feed: VacancyFeed | null) => {
  const minutes = feed?.intervalMinutes ?? 0
  return (minutes > 0 ? minutes : FALLBACK_INTERVAL_MINUTES) * 60_000
}

/**
 * One address, fetched once and shared by every component that reads it, so a
 * grid of cells holds one copy. While any subscriber is mounted, it refetches
 * on the feed's own `intervalMinutes`, paused while the tab is hidden.
 */
function createFeedStore(url: string) {
  let pending: Promise<VacancyFeed | null> | null = null
  let inFlight = false
  let loaded: VacancyFeed | null = null
  let lastFetchedAt = 0
  let subscribers = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<() => void>()

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const schedule = () => {
    clearTimer()
    if (subscribers === 0 || isHidden()) return
    const now = Date.now()
    // Once we have a copy, sleep until 9am SGT while NTU's vacancy page is
    // closed overnight so tabs do not poll unchanged data for 11 hours.
    const delay =
      loaded !== null && !ntuVacancyPageOpen(now)
        ? msUntilVacancyOpen(now)
        : Math.max(0, lastFetchedAt + intervalOf(loaded) - now)
    timer = setTimeout(() => {
      timer = null
      if (subscribers === 0 || isHidden() || inFlight) return
      void startFetch()
    }, delay)
  }

  const onVisibilityChange = () => {
    if (document.hidden) {
      clearTimer()
      return
    }
    if (subscribers === 0) return
    if (pending === null && !inFlight) {
      void startFetch()
      return
    }
    const now = Date.now()
    if (loaded !== null && !ntuVacancyPageOpen(now)) {
      schedule()
      return
    }
    if (now - lastFetchedAt >= intervalOf(loaded)) {
      if (!inFlight) void startFetch()
    } else {
      schedule()
    }
  }

  function startFetch(): Promise<VacancyFeed | null> {
    if (inFlight) return pending!
    inFlight = true
    lastFetchedAt = Date.now()
    const request = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`vacancies ${res.status}`)
        return res.json() as Promise<VacancyFeed>
      })
      .then((feed) => {
        loaded = feed
        for (const listener of listeners) listener()
        return feed
      })
      .catch((e) => {
        // Forget the failure, so the next component that asks tries again.
        pending = null
        reportError("vacancies_fetch", e)
        return null
      })
      .finally(() => {
        inFlight = false
        schedule()
      })
    pending = request
    return request
  }

  return {
    /** The feed, asked for once per page load. */
    fetch: () => pending ?? startFetch(),
    /** Keep the feed fresh until the returned function is called. */
    retain: () => {
      subscribers += 1
      if (subscribers === 1)
        document.addEventListener("visibilitychange", onVisibilityChange)
      if (loaded !== null) schedule()
      return () => {
        subscribers -= 1
        if (subscribers > 0) return
        clearTimer()
        document.removeEventListener("visibilitychange", onVisibilityChange)
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => loaded
  }
}

type FeedStore = ReturnType<typeof createFeedStore>

const everyCourse = createFeedStore("/api/vacancies")
const oneCourse = new Map<string, FeedStore>()

const courseStore = (code: string) => {
  let store = oneCourse.get(code)
  if (!store) {
    store = createFeedStore(`/api/vacancies/${encodeURIComponent(code)}`)
    oneCourse.set(code, store)
  }
  return store
}

const getServerSnapshot = () => null

function useFeedCourse(
  store: FeedStore,
  code: string,
  semester: string,
  enabled: boolean
): CourseVacancies | null {
  const feed = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    getServerSnapshot
  )

  useEffect(() => {
    if (!enabled) return
    const release = store.retain()
    if (!isHidden()) void store.fetch()
    return release
  }, [store, enabled])

  if (!enabled || !feed || feed.semester !== semester) return null
  return feed.courses[code] ?? null
}

/** Every course's vacancies, for tools that weigh many courses at once. */
export const fetchVacancies = () => everyCourse.fetch()

/** Settles once `useModulePageVacancies` has its answer, or has failed. */
export const fetchModulePageVacancies = (code: string) =>
  courseStore(code).fetch()

/**
 * One course's vacancies, or null when there are none to show: still loading,
 * the feed is for another semester, or NTU does not list the course. `semester`
 * is "2026_2". Reads the whole feed, which every course in a plan shares, or on
 * a module page the course's own copy, which is already there.
 */
export const useCourseVacancies = (
  code: string,
  semester: string,
  enabled = true
) => useFeedCourse(oneCourse.get(code) ?? everyCourse, code, semester, enabled)

/**
 * The same for a module page, which needs one course: a request of its own,
 * about 0.5 KB instead of 20 KB, that also says how long each index took to
 * fill (`timeToFull`).
 */
export const useModulePageVacancies = (
  code: string,
  semester: string,
  enabled: boolean
) => useFeedCourse(courseStore(code), code, semester, enabled)
