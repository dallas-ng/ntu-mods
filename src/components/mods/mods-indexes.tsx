"use client"

import { useEffect, useId, useMemo, useState, type ReactNode } from "react"

import {
  fetchModulePageVacancies,
  useModulePageVacancies
} from "@/hooks/use-vacancies"
import { INDEX_SWAP_LIVE } from "@/lib/swap/config"
import { ownSessions } from "@/lib/own-sessions"
import { withUnscheduledIndexes } from "@/lib/vacancy/filter"
import { cn } from "@/lib/utils"

import { cardVariants } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionHeading } from "@/components/header"

import ModsIndexTable from "./mods-index-table"
import {
  EMPTY_INDEX_FILTERS,
  filterIndexes,
  IndexFilterRow,
  NoMatchingIndexes,
  type IndexFilters
} from "./mods-index-filters"
import { IndexViewTabs, type IndexView } from "./mods-index-view"
import ModsIndexesTable from "./mods-vacancies"

/** The swap column shows in development before launch. */
const SWAPS_ENABLED = INDEX_SWAP_LIVE || import.meta.env.DEV

interface Props {
  moduleKey: string
  /** "2026_2": vacancies only show for the semester NTU is registering. */
  semester: string
  indexes: Record<string, Index[]>
  /** Only the current offering has vacancy numbers to show. */
  showVacancies: boolean
  /** The timetable grid as static HTML: the server and first client render. */
  children?: ReactNode
}

/**
 * The module's indexes: a table of classes and vacancies, or the timetable
 * grid, picked with a toggle. One filter row applies to both views. The choice
 * is remembered per browser. The inline script in ModsModulePage.astro reads it
 * before the section paints and marks the root, so the saved view is there at
 * first paint instead of swapping in after mount. React takes over from the
 * same attribute once it mounts.
 */
const ModsIndexes = ({
  moduleKey,
  semester,
  indexes,
  showVacancies,
  children
}: Props) => {
  const [view, setView] = useState<IndexView>("table")
  const [filters, setFilters] = useState<IndexFilters>(EMPTY_INDEX_FILTERS)
  // False for the server render and the first client render, so the static
  // grid from Astro hydrates without a mismatch. True once mounted.
  const [mounted, setMounted] = useState(false)
  // The feed can resolve without this module, which also leaves `course` null,
  // so the filter row needs its own signal for "still loading".
  const [vacanciesLoading, setVacanciesLoading] = useState(showVacancies)
  const course = useModulePageVacancies(moduleKey, semester, showVacancies)

  useEffect(() => {
    setMounted(true)
    if (document.documentElement.dataset.indexView === "timetable") {
      setView("timetable")
    }
  }, [])

  useEffect(() => {
    if (!showVacancies) return
    let live = true
    // The same request as above; this only watches for it to settle.
    fetchModulePageVacancies(moduleKey).then(() => {
      if (live) setVacanciesLoading(false)
    })
    return () => {
      live = false
    }
  }, [moduleKey, showVacancies])

  const changeView = (next: IndexView) => {
    setView(next)
    document.documentElement.dataset.indexView = next
  }

  const scheduled = Object.keys(indexes).length
  // With the indexes that only the vacancy page lists, once it has loaded.
  const listed = useMemo(
    () => withUnscheduledIndexes(indexes, course),
    [indexes, course]
  )
  const hasIndexes = Object.keys(listed).length > 0
  // Own classes come from the unfiltered indexes, so a filter that leaves one
  // index does not make its lectures look like its own classes. Nor from
  // `listed`: an index with no classes would leave none shared.
  const own = useMemo(() => ownSessions(indexes), [indexes])
  const filtered = useMemo(
    () => filterIndexes(listed, own, filters, course),
    [listed, own, filters, course]
  )
  // The grid has nowhere to put an index with no classes, so it counts them.
  const onGrid = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(filtered).filter(([, classes]) => classes.length > 0)
      ),
    [filtered]
  )
  const offGrid = Object.keys(filtered).length - Object.keys(onGrid).length
  const offGridNote =
    offGrid === 1
      ? "1 index has no class times. It is in the table."
      : `${offGrid} indexes have no class times. They are in the table.`

  // The panels sit outside <Tabs> (the filters go between them), so the
  // triggers point at them by these ids rather than Radix's own, which would
  // name panels that are never rendered.
  const panelId = useId()
  const headingId = `${panelId}-heading`

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <SectionHeading id={headingId}>Available indexes</SectionHeading>
        <IndexViewTabs view={view} onChange={changeView} panelId={panelId} />
      </div>

      {hasIndexes && (
        <IndexFilterRow
          filters={filters}
          onChange={setFilters}
          hasVacancies={Boolean(course)}
          showVacancies={showVacancies}
          vacanciesLoading={vacanciesLoading}
          updatedAt={course ? course.at : null}
        />
      )}

      <div
        id={`${panelId}-table`}
        role="tabpanel"
        aria-label="Table"
        data-index-panel="table">
        {hasIndexes ? (
          <ModsIndexesTable
            indexes={filtered}
            own={own}
            course={course}
            showVacancies={showVacancies}
            vacanciesLoading={vacanciesLoading}
            swaps={
              SWAPS_ENABLED && showVacancies && scheduled >= 2
                ? { code: moduleKey, semester }
                : undefined
            }
          />
        ) : (
          <div className={cn(cardVariants(), "p-5 text-center text-sm")}>
            {/* The vacancies can still bring an index. */}
            {vacanciesLoading ? (
              <Skeleton className="mx-auto h-5 w-60" />
            ) : (
              <p className="text-muted-foreground">
                No class times listed for this semester
              </p>
            )}
          </div>
        )}
      </div>

      <div
        id={`${panelId}-timetable`}
        role="tabpanel"
        aria-label="Timetable"
        data-index-panel="timetable">
        {/* Astro's children are static HTML. Keep them for the server render
            and the first client render, then swap in the live grid: its scroll
            fades, hover highlighting and tooltips need client-side measurement
            and state that static HTML never gets. */}
        {mounted && scheduled > 0 ? (
          Object.keys(onGrid).length > 0 ? (
            <>
              <ModsIndexTable
                indexes={onGrid}
                vacancySemester={showVacancies ? semester : undefined}
                course={moduleKey}
              />
              {offGrid > 0 && (
                <p className="text-muted-foreground mt-3 text-sm">
                  {offGridNote}
                </p>
              )}
            </>
          ) : offGrid > 0 ? (
            <p className="border-border text-muted-foreground rounded-xl border border-dashed p-4 text-center text-sm">
              {offGridNote}
            </p>
          ) : (
            <NoMatchingIndexes hasVacancies={Boolean(course)} />
          )
        ) : (
          <>
            {children}
            {offGrid > 0 && (
              <p className="text-muted-foreground mt-3 text-sm">
                {offGridNote}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
}

export default ModsIndexes
