"use client"

import { useMemo, useState } from "react"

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
  type IndexFilters
} from "@/components/mods/mods-index-filters"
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
  const [year, term] = semester.split("_")
  const { indexes: all, isLoading } = useSeasonIndexes(year, term)
  const indexes = useMemo(() => all[code] ?? {}, [all, code])
  const own = useMemo(() => ownSessions(indexes), [indexes])
  // The column and its filter only show when NTU lists the module.
  const course = useCourseVacancies(code, semester)
  const fillTimes = useVacancyHistory(code, semester)

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      nested={false}
      focusPanel
      title={`All ${code} indexes`}
      description={
        mine
          ? `You have ${mine}. Pick the index you want instead.`
          : "Pick the index you want."
      }
      showDescription
      // Held at the top, so filtering rows out does not move the filters.
      className="top-[8vh] max-h-[84vh] translate-y-0 sm:max-w-4xl"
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
          <IndexFilterRow
            filters={filters}
            onChange={setFilters}
            hasVacancies={!!course}
            showVacancies={!!course}
            vacanciesLoading={false}
            updatedAt={course?.at ?? null}
          />
          <ModsIndexesTable
            indexes={filterIndexes(indexes, own, filters, course)}
            own={own}
            course={course}
            fillTimes={fillTimes}
            showVacancies={!!course}
            vacanciesLoading={false}
            swaps={swaps}
            showAll
          />
        </div>
      )}
    </ResponsiveModal>
  )
}

export default IndexesDialog
