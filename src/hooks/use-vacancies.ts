"use client"

import { createPolledStore } from "@/lib/polled-store"
import type { VacancyFeed } from "@/lib/vacancy/feed"

/**
 * When the sweep is off, or the first request failed, still check hourly: the
 * edge serves the feed from cache, and a tab left open then notices
 * registration starting or the feed recovering.
 */
const FALLBACK_INTERVAL_MINUTES = 60

/** One request per page load; the route is cached at the edge for a minute. */
const store = createPolledStore<VacancyFeed>({
  url: "/api/vacancies",
  feature: "vacancies_fetch",
  interval: ({ intervalMinutes }) =>
    (intervalMinutes || FALLBACK_INTERVAL_MINUTES) * 60_000,
  retry: FALLBACK_INTERVAL_MINUTES * 60_000
})

/** The feed, fetched if it has not been. Null when that fails. */
export async function fetchVacancies(): Promise<VacancyFeed | null> {
  if (!store.get().data) await store.refresh()
  return store.get().data
}

/**
 * One course's vacancies, or null when there are none to show: still loading,
 * the feed is for another semester, or NTU does not list the course. `semester`
 * is "2026_2". Every caller reads the same store, so a component that mounts
 * after the feed has loaded renders with it straight away, and the feed's
 * arrival is one render per subscriber rather than an effect and a state copy
 * each. While any subscriber is mounted, the feed refetches on its
 * `intervalMinutes` cadence, paused while the tab is hidden.
 */
export function useCourseVacancies(
  moduleKey: string,
  semester: string,
  enabled = true
) {
  const { data: feed } = store.use(enabled)
  if (!enabled || !feed || feed.semester !== semester) return null
  return feed.courses[moduleKey] ?? null
}

/** The feed has arrived or failed, or is not wanted. */
export function useVacanciesSettled(enabled: boolean) {
  const { data, failed } = store.use(enabled)
  return !enabled || !!data || failed
}
