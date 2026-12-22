"use client"

import { useEffect, useMemo, useRef, useState } from "react"

import { useAllModules } from "@/hooks/use-all-modules"
import { useFavourites } from "@/hooks/use-favourites"
import { usePathname } from "@/hooks/use-pathname"
import { replaceSearchParams, useSearchParams } from "@/hooks/use-search-params"
import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { hasSignedInBefore, useSwapMe } from "@/hooks/use-swap-me"
import { track } from "@/lib/analytics"
import { formatCount } from "@/lib/format"
import { latestSemester, latestYear } from "@/lib/semesters"
import {
  groupBoard,
  levelOf,
  parseBoardParams,
  PRESETS,
  type BoardContext,
  type BoardFilters,
  type SwapSort
} from "@/lib/swap/board-view"
import { isSwapOpen } from "@/lib/swap/phase"
import type { IndexRef, SwapBoard } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { useBoundState } from "@/state/bound.state"
import { CURRENT_SEMESTER_CODE } from "@/state/timetable.state"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from "@/components/ui/accordion"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { SearchField } from "@/components/ui/search-field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { textLinkVariants } from "@/components/ui/text-link"
import ModsFavouriteButton from "@/components/mods/mods-favourite-button"
import type { FacetKey } from "@/components/mods/mods-filter-shared"
import ShowMore from "@/components/mods/show-more"

import BrowseFilters, { FILTER_ROW } from "./browse-filters"
import BrowseModule, { type ModuleContext } from "./browse-module"
import { useNow } from "./use-now"
import { agoLabel } from "./utils"

const MODULES_SHOWN = 20
const AUTO_OPEN_MAX = 3
const SEARCH_SETTLE_MS = 1000
const CLICK_SETTLE_MS = 800

const SORT_LABELS: Record<SwapSort, string> = {
  active: "Most active",
  latest: "Latest",
  code: "Module code"
}

type Filter = "preset" | "level" | "school" | "day" | "sort"

const ListSkeleton = () => (
  <div className="space-y-2">
    {Array.from({ length: 8 }, (_, i) => (
      <div
        key={i}
        className={cn(
          cardVariants(),
          "flex items-center gap-4 py-3 pr-14 pl-5"
        )}>
        <div className="min-w-0 flex-1">
          <div className="flex h-5 items-center">
            <Skeleton className="h-4 w-48 max-w-full" />
          </div>
          <div className="flex h-4 items-center sm:hidden">
            <Skeleton className="h-3 w-28" />
          </div>
        </div>
        <Skeleton className="h-3 w-28 max-sm:hidden" />
      </div>
    ))}
  </div>
)

export const BrowseSkeleton = () => (
  <div className="space-y-3" aria-label="Loading swaps">
    <div className="flex gap-2">
      <Skeleton className="h-9 flex-1" />
      <Skeleton className="h-9 w-36" />
    </div>
    <div className={FILTER_ROW}>
      {["w-32", "w-28", "w-20", "w-24", "w-20"].map((width, i) => (
        <Skeleton key={i} className={cn("h-8 shrink-0 rounded-full", width)} />
      ))}
    </div>
    <div className="flex h-4 items-center">
      <Skeleton className="h-3 w-32" />
    </div>
    <ListSkeleton />
  </div>
)

const Browse = ({
  board,
  failed,
  onRetry,
  onHave,
  onPost
}: {
  board: SwapBoard | null
  failed: boolean
  onRetry: () => void
  onHave: (have: IndexRef, want: IndexRef) => void
  onPost: () => void
}) => {
  const [query, setQuery] = useState("")
  const pathname = usePathname()
  const params = useSearchParams()
  const filters: BoardFilters = { query, ...parseBoardParams(params) }
  const { show, levels, schools, days, sort } = filters

  const semester = board?.semester ?? `${latestYear}_${latestSemester}`
  const [year, term] = semester.split("_")
  const { modules, isLoading: modulesLoading } = useAllModules()
  const { indexes, isLoading: indexesLoading } = useSeasonIndexes(
    year,
    term,
    days.length > 0
  )
  const [signedIn, setSignedIn] = useState(false)
  useEffect(() => setSignedIn(hasSignedInBefore()), [])
  const { me } = useSwapMe(signedIn)
  const { favouriteModules } = useFavourites()
  const timetable = useBoundState((s) => s.timetables[s.timetableIndex])
  const planSemester = useBoundState((s) => s.planSemesters[s.timetableIndex])
  const now = useNow()

  // A plan built for another semester holds none of this board's indexes.
  const plan =
    !planSemester || planSemester === CURRENT_SEMESTER_CODE
      ? (timetable ?? {})
      : {}
  const watches = me?.signedIn ? me.watches : []
  const titles = useMemo(
    () => new Map(modules.map((m) => [m.code, m.title])),
    [modules]
  )
  const context: BoardContext = {
    titles,
    schools: new Map(modules.map((m) => [m.code, m.faculty ?? ""])),
    plan,
    favourites: favouriteModules,
    watches,
    indexes
  }
  const groups = board ? groupBoard(board, filters, context) : []

  const active =
    query.trim() !== "" ||
    show !== null ||
    levels.length + schools.length + days.length > 0
  const filterKey = [query.trim(), show, levels, schools, days].join("|")
  const [view, setView] = useState({
    key: filterKey,
    open: {} as Record<string, boolean>,
    limit: MODULES_SHOWN
  })
  if (view.key !== filterKey)
    setView({ key: filterKey, open: {}, limit: MODULES_SHOWN })

  const timers = useRef<Partial<Record<Filter, number>>>({})
  useEffect(() => {
    const pending = timers.current
    return () => Object.values(pending).forEach((id) => clearTimeout(id))
  }, [])
  const trackFilter = (filter: Filter, value: string) => {
    clearTimeout(timers.current[filter])
    timers.current[filter] = window.setTimeout(
      () => track("index_swap_browse_filtered", { filter, value }),
      CLICK_SETTLE_MS
    )
  }

  const resultCount = useRef(0)
  resultCount.current = groups.length
  const lastSearch = useRef("")
  useEffect(() => {
    const value = query.trim()
    if (!value) {
      lastSearch.current = ""
      return
    }
    const id = setTimeout(() => {
      if (value === lastSearch.current) return
      lastSearch.current = value
      track("index_swap_browse_filtered", {
        filter: "search",
        value,
        result_count: resultCount.current
      })
    }, SEARCH_SETTLE_MS)
    return () => clearTimeout(id)
  }, [query])

  const writeParams = (change: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(window.location.search)
    change(next)
    replaceSearchParams(
      pathname,
      next.toString().replace(/%3A/g, ":").replace(/%2C/g, ",")
    )
  }
  const setFilter = (filter: Filter, param: string, value: string) => {
    writeParams((next) => (value ? next.set(param, value) : next.delete(param)))
    trackFilter(filter, value || "all")
  }
  const clearAll = () => {
    setQuery("")
    writeParams((next) =>
      ["show", "level", "school", "day"].forEach((p) => next.delete(p))
    )
  }

  if (!board)
    return failed ? (
      <Alert variant="destructive">
        <AlertDescription>
          Could not load swaps.
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      <BrowseSkeleton />
    )

  const open = isSwapOpen(board.phase)

  if (board.offers.length === 0 && board.recentlyTaken.length === 0)
    return (
      <div className={cn(cardVariants(), "space-y-3 p-5 text-center text-sm")}>
        <p className="text-muted-foreground">No swaps posted yet.</p>
        {open && (
          <Button size="sm" onClick={onPost}>
            Post yours
          </Button>
        )}
      </div>
    )

  const boardCodes = new Set([
    ...board.offers.map((o) => o.code),
    ...board.recentlyTaken.map((t) => t.a.code)
  ])
  const present = {
    moduleLevel: new Set([...boardCodes].map(levelOf)),
    moduleFaculty: new Set(
      [...boardCodes].map((code) => context.schools.get(code) ?? "")
    )
  }
  const countOption = (key: FacetKey, value: string) =>
    groupBoard(
      board,
      {
        ...filters,
        [key === "moduleLevel" ? "levels" : "schools"]: [value]
      },
      context
    ).length

  const hasPlan = Object.keys(plan).length > 0
  const presets = PRESETS.filter((preset) => {
    if (preset === show) return true
    if (preset === "mine" || preset === "modules") return hasPlan
    if (preset === "watching")
      return favouriteModules.length > 0 || watches.length > 0
    return true
  })

  // Filtering before these arrive would show the wrong results.
  const pending =
    (days.length > 0 && indexesLoading) ||
    (schools.length > 0 && modulesLoading)

  const moduleContext: ModuleContext = {
    semester,
    stats: board.stats,
    now,
    plan,
    watches: me?.signedIn && me.onboarded ? me.watches : null,
    onHave: open ? onHave : null
  }
  const shown = groups.slice(0, view.limit)
  const autoOpen =
    boardCodes.size === 1 || (active && groups.length <= AUTO_OPEN_MAX)
  const opened = shown
    .map((g) => g.code)
    .filter((code) => view.open[code] ?? autoOpen)
  const offering = groups.reduce((sum, g) => sum + g.requests, 0)

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <SearchField
          aria-label="Search swaps by module code, title or index"
          placeholder="Module or index"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          wrapperClassName="min-w-0 flex-1"
        />
        <Select
          value={sort}
          onValueChange={(next) => {
            writeParams((p) =>
              next === "active" ? p.delete("sort") : p.set("sort", next)
            )
            trackFilter("sort", next)
          }}>
          <SelectTrigger aria-label="Sort by" className="w-36 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {Object.entries(SORT_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <BrowseFilters
        filters={filters}
        presets={presets}
        present={present}
        countOption={countOption}
        onPreset={(next) => setFilter("preset", "show", next ?? "")}
        onFacet={(param, next) => setFilter(param, param, next.join(","))}
        onClearAll={active ? clearAll : undefined}
      />
      <p
        aria-live="polite"
        className={
          // Nothing found has its own line below.
          !pending && groups.length === 0
            ? "sr-only"
            : "text-muted-foreground min-h-4 text-xs tabular-nums"
        }>
        {!pending &&
          `${formatCount(groups.length)} ${
            groups.length === 1 ? "module" : "modules"
          } · ${formatCount(offering)} offering`}
      </p>

      {pending ? (
        <ListSkeleton />
      ) : groups.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No swaps match these filters.{" "}
          <button
            type="button"
            className={textLinkVariants({ variant: "action" })}
            onClick={clearAll}>
            Clear all
          </button>
        </p>
      ) : (
        <Accordion
          type="multiple"
          value={opened}
          onValueChange={(next) =>
            setView((v) => ({
              ...v,
              open: {
                ...v.open,
                ...Object.fromEntries(
                  shown.map((g) => [g.code, next.includes(g.code)])
                )
              }
            }))
          }
          className="space-y-2">
          {shown.map((group) => (
            <AccordionItem
              key={group.code}
              value={group.code}
              className={cn(cardVariants(), "overflow-hidden border-b-0")}>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 px-5">
                <AccordionTrigger className="min-w-0 items-center py-3 hover:no-underline">
                  <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                    <span className="flex min-w-0 items-baseline gap-2 sm:gap-4">
                      <span className="shrink-0 font-semibold sm:w-16">
                        {group.code}
                      </span>
                      <span className="truncate font-normal">
                        {titles.get(group.code)}
                      </span>
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs font-normal tabular-nums">
                      {group.requests} offering
                      {now !== null &&
                        ` · ${agoLabel("", group.latest, now).trim()}`}
                    </span>
                  </span>
                </AccordionTrigger>
                <ModsFavouriteButton
                  moduleKey={group.code}
                  // The icon, not its tap target, lines up with the buttons below.
                  className="-mr-2.5 size-9"
                />
              </div>
              <AccordionContent className="pb-0">
                <BrowseModule
                  key={filterKey}
                  group={group}
                  {...moduleContext}
                />
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      )}
      {!pending && groups.length > shown.length && (
        <ShowMore
          shown={shown.length}
          total={groups.length}
          onClick={() =>
            setView((v) => ({ ...v, limit: v.limit + MODULES_SHOWN }))
          }
        />
      )}
    </div>
  )
}

export default Browse
