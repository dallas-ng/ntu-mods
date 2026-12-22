"use client"

import { useId, useMemo, useState } from "react"

import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { useVacancyHistory } from "@/hooks/use-vacancy-history"
import { ownSessions } from "@/lib/common-lecture"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { Skeleton } from "@/components/ui/skeleton"
import { TextLink } from "@/components/ui/text-link"
import {
  EMPTY_INDEX_FILTERS,
  filterIndexes,
  IndexFilterRow,
  NoMatchingIndexes,
  type IndexFilters
} from "@/components/mods/mods-index-filters"
import ModsIndexTable from "@/components/mods/mods-index-table"
import {
  IndexViewTabs,
  savedIndexView
} from "@/components/mods/mods-index-view"
import ModsIndexesTable, {
  type SwapColumn
} from "@/components/mods/mods-vacancies"

/** Every index of a module, as on its page, without leaving the Browse tab. */
const IndexesDialog = ({
  swaps,
  onClose
}: {
  swaps: SwapColumn
  onClose: () => void
}) => {
  const { code, semester, mine } = swaps
  const [filters, setFilters] = useState<IndexFilters>(EMPTY_INDEX_FILTERS)
  const [view, setView] = useState(savedIndexView)
  const panelId = useId()
  const [year, term] = semester.split("_")
  const { indexes: all, isLoading } = useSeasonIndexes(year, term)
  const indexes = useMemo(() => all[code] ?? {}, [all, code])
  const own = useMemo(() => ownSessions(indexes), [indexes])
  // The column and its filter only show when NTU lists the module.
  const course = useCourseVacancies(code, semester)
  const fillTimes = useVacancyHistory(code, semester)
  const filtered = useMemo(
    () => filterIndexes(indexes, own, filters, course),
    [indexes, own, filters, course]
  )

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      nested={false}
      focusPanel
      title={`All ${code} indexes`}
      description={[
        mine && `You have ${mine}.`,
        // Only the table has Swap beside each index.
        view === "table"
          ? "Pick the index you want."
          : "Switch to Table to pick an index."
      ]
        .filter(Boolean)
        .join(" ")}
      showDescription
      // Held at the top, so filtering rows out does not move the filters.
      className="top-[8vh] max-h-[84vh] translate-y-0 sm:max-w-5xl"
      footer={
        <p className="text-sm">
          <TextLink href={`/mods/${code}`}>Open the {code} page</TextLink>
        </p>
      }>
      {isLoading ? (
        <div className="space-y-4" aria-label="Loading indexes">
          <Skeleton className="h-8 w-40 rounded-full" />
          <Skeleton className="h-80 w-full rounded-xl" />
        </div>
      ) : Object.keys(indexes).length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No indexes listed for this semester.
        </p>
      ) : (
        <div className="space-y-4 max-sm:min-h-[60svh]">
          <div className="flex flex-col gap-3 sm:flex-row-reverse sm:items-center sm:justify-between">
            <IndexViewTabs view={view} onChange={setView} panelId={panelId} />
            <IndexFilterRow
              filters={filters}
              onChange={setFilters}
              hasVacancies={!!course}
              showVacancies={!!course}
              vacanciesLoading={false}
              updatedAt={course?.at ?? null}
            />
          </div>
          <div
            id={`${panelId}-table`}
            role="tabpanel"
            aria-label="Table"
            hidden={view !== "table"}>
            <ModsIndexesTable
              indexes={filtered}
              own={own}
              course={course}
              fillTimes={fillTimes}
              showVacancies={!!course}
              vacanciesLoading={false}
              swaps={swaps}
              showAll
            />
          </div>
          <div
            id={`${panelId}-timetable`}
            role="tabpanel"
            aria-label="Timetable"
            hidden={view !== "timetable"}>
            {view === "timetable" &&
              (Object.keys(filtered).length > 0 ? (
                <ModsIndexTable
                  indexes={filtered}
                  vacancySemester={semester}
                  course={code}
                />
              ) : (
                <NoMatchingIndexes hasVacancies={!!course} />
              ))}
          </div>
        </div>
      )}
    </ResponsiveModal>
  )
}

export default IndexesDialog
