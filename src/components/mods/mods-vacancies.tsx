"use client"

import { useRef, useState } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  VACANCY_TONE_CLASS,
  vacancyLabel,
  vacancyTone
} from "@/lib/vacancy/format"
import { fillLabel } from "@/lib/vacancy/history"
import type { CourseVacancies } from "@/lib/vacancy/feed"

import ModuleSwapCell from "../swap/module-swap-cell"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from "../ui/tooltip"
import { Skeleton } from "../ui/skeleton"
import { textLinkVariants } from "../ui/text-link"
import { IndexDetailsTooltip } from "./class-slot-tooltip"
import { ClassSlots } from "./class-slots"
import { NoMatchingIndexes } from "./mods-index-filters"

/** Rows shown before "Show all". */
const COLLAPSED_ROWS = 10

export interface SwapColumn {
  code: string
  semester: string
  /** The index the student holds, marked as theirs. */
  mine?: string
  /** "SC2002 10234" of each index their live requests want. */
  requested?: Set<string>
  /**
   * Picks an index in place, for a table on the marketplace itself. Left out,
   * Swap links there. Null when requests are not open.
   */
  onSwap?: ((index: string) => void) | null
}

interface Props {
  /** The offering's classes per index, already filtered. */
  indexes: Record<string, Index[]>
  /** Own classes per index, from the unfiltered list, for the Classes column. */
  own: Record<string, Index[]>
  /** Only the current offering has vacancy numbers to show and sort by. */
  course: CourseVacancies | null
  /** Whether the Vacancies column and fill note belong on this page at all. */
  showVacancies: boolean
  /** Whether the vacancy feed has not settled yet. */
  vacanciesLoading: boolean
  /** Set to add the index swap column. */
  swaps?: SwapColumn
  /** Every row from the start, for a table that scrolls by itself. */
  showAll?: boolean
}

type SortKey = "index" | "vacancies"

interface Sort {
  key: SortKey
  dir: "asc" | "desc"
}

const DEFAULT_SORT: Sort = { key: "index", dir: "asc" }

type Row = [string, Index[]]

const byIndex = (a: Row, b: Row) =>
  a[0].localeCompare(b[0], "en", { numeric: true })

/** Index ascending, or vacancies with indexes NTU does not list last. */
function sortRows(rows: Row[], sort: Sort, course: Props["course"]) {
  const sorted = [...rows]
  if (sort.key === "index") {
    sorted.sort((a, b) => (sort.dir === "asc" ? byIndex(a, b) : byIndex(b, a)))
    return sorted
  }
  const vacancies = (row: Row) => course?.indexes[row[0]]?.[0]
  sorted.sort((a, b) => {
    const pa = vacancies(a)
    const pb = vacancies(b)
    if (pa === undefined || pb === undefined) {
      if (pa === undefined && pb === undefined) return byIndex(a, b)
      return pa === undefined ? 1 : -1
    }
    if (pa !== pb) return sort.dir === "desc" ? pb - pa : pa - pb
    return byIndex(a, b)
  })
  return sorted
}

function SortHeader({
  label,
  active,
  direction,
  disabled = false,
  onClick
}: {
  label: string
  active: boolean
  direction: "asc" | "desc"
  disabled?: boolean
  onClick: () => void
}) {
  const Icon = !active ? ArrowUpDown : direction === "asc" ? ArrowUp : ArrowDown
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="hover:bg-accent -m-1 inline-flex items-center gap-1 rounded-md p-1 transition-colors disabled:pointer-events-none disabled:opacity-50">
      {label}
      <Icon className="text-muted-foreground size-3" aria-hidden />
    </button>
  )
}

/**
 * The module's indexes as a table: each index's own classes, and, when NTU's
 * vacancy feed lists the module, the vacancies, the waitlist and how long it
 * took to fill. Sorting and collapsing live here; the filters live above so
 * they apply to the timetable too.
 */
const ModsIndexesTable = ({
  indexes,
  own,
  course,
  showVacancies,
  vacanciesLoading,
  swaps,
  showAll = false
}: Props) => {
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT)
  const [expanded, setExpanded] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const rows = sortRows(Object.entries(indexes), sort, course)
  // Picking is the point of this table there, so on phones it goes under the
  // classes rather than off the side.
  const inPlace = swaps?.onSwap !== undefined
  const collapsible = !showAll && rows.length > COLLAPSED_ROWS
  const shown = expanded || showAll ? rows : rows.slice(0, COLLAPSED_ROWS)
  const anyFill = Object.keys(course?.timeToFull ?? {}).length > 0

  const ariaSort = (key: SortKey): "ascending" | "descending" | "none" =>
    sort.key === key
      ? sort.dir === "asc"
        ? "ascending"
        : "descending"
      : "none"

  const toggleSort = (key: SortKey) =>
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "vacancies" ? "desc" : "asc" }
    )

  const toggleExpanded = () => {
    if (!expanded) {
      setExpanded(true)
      return
    }
    setExpanded(false)
    // Bring the table's top back into view if collapsing left it above it.
    if (rootRef.current && rootRef.current.getBoundingClientRect().top < 0) {
      rootRef.current.scrollIntoView({ block: "start", behavior: "smooth" })
    }
  }

  return (
    <div ref={rootRef} className="scroll-mt-28 space-y-3">
      {rows.length === 0 ? (
        <NoMatchingIndexes hasVacancies={Boolean(course)} />
      ) : (
        <TooltipProvider delayDuration={200}>
          <div className="overflow-x-auto">
            <table className="data-table w-full tabular-nums">
              <thead>
                <tr>
                  <th
                    scope="col"
                    aria-sort={ariaSort("index")}
                    className="w-px">
                    <SortHeader
                      label="Index"
                      active={sort.key === "index"}
                      direction={sort.dir}
                      onClick={() => toggleSort("index")}
                    />
                  </th>
                  <th scope="col">Classes</th>
                  {showVacancies && (
                    <th
                      scope="col"
                      aria-sort={course ? ariaSort("vacancies") : "none"}>
                      <SortHeader
                        label="Vacancies"
                        active={sort.key === "vacancies"}
                        direction={sort.dir}
                        disabled={!course}
                        onClick={() => toggleSort("vacancies")}
                      />
                    </th>
                  )}
                  {swaps && (
                    <th scope="col" className={cn(inPlace && "max-sm:hidden")}>
                      Swaps
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map(([index], rowIndex) => {
                  const counts = course?.indexes[index]
                  const fill = course?.timeToFull?.[index]
                  // We have no classes for it yet, so a swap cannot name it.
                  const scheduled = indexes[index].length > 0
                  const details = [
                    counts && counts[1] > 0 && `${counts[1]} waiting`,
                    fill !== undefined && fillLabel(fill)
                  ].filter(
                    (detail): detail is string => typeof detail === "string"
                  )
                  return (
                    <tr key={index}>
                      <th
                        scope="row"
                        className={cn(
                          "!bg-background w-px !font-medium",
                          rowIndex === shown.length - 1
                            ? "!border-b-0"
                            : "!border-b"
                        )}>
                        <Tooltip>
                          {/* The index number opens the same details for the
                            whole index, shared lectures included. */}
                          <TooltipTrigger
                            type="button"
                            className="hover:bg-accent focus-visible:ring-ring/50 -mx-1 inline-flex items-center rounded-md px-1 py-0.5 whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px]">
                            {index}
                          </TooltipTrigger>
                          <TooltipContent
                            side="top"
                            className="max-w-none text-left">
                            <IndexDetailsTooltip
                              indexKey={index}
                              sessions={indexes[index] ?? []}
                              counts={counts}
                              fillMs={fill}
                            />
                          </TooltipContent>
                        </Tooltip>
                        {swaps?.mine === index && (
                          <span className="text-primary block text-xs">
                            Yours
                          </span>
                        )}
                      </th>
                      <td>
                        {scheduled ? (
                          <ClassSlots
                            index={index}
                            own={own[index] ?? []}
                            sessions={indexes[index]}
                          />
                        ) : (
                          <p className="text-muted-foreground">
                            No class times listed
                          </p>
                        )}
                        {swaps && inPlace && scheduled && (
                          <div className="mt-1 sm:hidden">
                            <ModuleSwapCell {...swaps} index={index} />
                          </div>
                        )}
                      </td>
                      {showVacancies && (
                        <td className="w-px sm:min-w-64 sm:whitespace-nowrap">
                          {!course && vacanciesLoading ? (
                            <Skeleton className="h-5 w-20 sm:w-28" />
                          ) : counts ? (
                            <div className="flex flex-col sm:flex-row sm:items-baseline">
                              <span
                                className={cn(
                                  vacancyTone(counts) === "full" &&
                                    "font-medium",
                                  VACANCY_TONE_CLASS[vacancyTone(counts)]
                                )}>
                                {vacancyLabel(counts)}
                              </span>
                              {/* "Full · 12 waiting · Filled after 2 hr" on one
                                line from sm, where rows are one line tall;
                                each detail on its own line below. */}
                              {details.length > 0 && (
                                <p className="text-muted-foreground text-xs">
                                  {details.map((detail) => (
                                    <span key={detail} className="max-sm:block">
                                      <span className="whitespace-pre max-sm:hidden">
                                        {" · "}
                                      </span>
                                      {detail}
                                    </span>
                                  ))}
                                </p>
                              )}
                            </div>
                          ) : (
                            <p className="text-muted-foreground">Not listed</p>
                          )}
                        </td>
                      )}
                      {swaps && (
                        <td className={cn("w-px", inPlace && "max-sm:hidden")}>
                          {scheduled && (
                            <ModuleSwapCell {...swaps} index={index} />
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </TooltipProvider>
      )}

      {rows.length > 0 && (collapsible || showVacancies) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          {collapsible && (
            <button
              type="button"
              className={cn(textLinkVariants({ variant: "action" }), "text-sm")}
              onClick={toggleExpanded}>
              {expanded ? "Show fewer" : `Show all ${rows.length} indexes`}
            </button>
          )}
          {showVacancies && (
            <p
              aria-hidden={!anyFill}
              className={cn(
                "text-muted-foreground text-xs",
                !anyFill && "invisible"
              )}>
              Fill times count from when NTUMods first saw a vacancy.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export default ModsIndexesTable
