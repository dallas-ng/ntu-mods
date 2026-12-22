"use client"

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"

import { useAllModules } from "@/hooks/use-all-modules"
import { useFavourites } from "@/hooks/use-favourites"
import { usePathname } from "@/hooks/use-pathname"
import { replaceSearchParams, useSearchParams } from "@/hooks/use-search-params"
import { hasSignedInBefore, useSwapMe } from "@/hooks/use-swap-me"
import { track } from "@/lib/analytics"
import { formatCount } from "@/lib/format"
import { latestSemester, latestYear } from "@/lib/semesters"
import {
  groupBoard,
  levelOf,
  parseBoardParams,
  type BoardContext,
  type BoardFilters,
  type Group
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
import { cardVariants, chipBase } from "@/components/ui/card"
import { SearchField } from "@/components/ui/search-field"
import { Skeleton } from "@/components/ui/skeleton"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"
import type { FacetKey } from "@/components/mods/mods-filter-shared"
import ShowMore from "@/components/mods/show-more"

import BrowseFilters from "./browse-filters"
import BrowseModule, { type ModuleContext } from "./browse-module"
import ModuleSources, { sourcesWidth } from "./module-sources"
import SwapDialog, { type Picked } from "./swap-dialog"
import { useNow } from "./use-now"
import { agoLabel, isLive, students } from "./utils"

const MODULES_SHOWN = 20
const MINE_SHOWN = 10
const SEARCH_SETTLE_MS = 1000
const CLICK_SETTLE_MS = 800

/** Search on its own line on phones, everything on one from sm. */
const TOOLBAR = "flex flex-wrap items-center gap-2"

type Filter = "level" | "school"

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
  <div className="space-y-6" aria-label="Loading swaps">
    <div className={TOOLBAR}>
      <Skeleton className="h-9 w-full sm:w-auto sm:flex-1" />
      <Skeleton className="h-8 w-20 rounded-full" />
      <Skeleton className="h-8 w-24 rounded-full" />
    </div>
    <div className="space-y-3">
      <div className="flex h-7 items-center">
        <Skeleton className="h-5 w-32" />
      </div>
      <ListSkeleton />
    </div>
  </div>
)

const Browse = ({
  board,
  failed,
  active,
  onRetry,
  onForm,
  onStart,
  onMine
}: {
  board: SwapBoard | null
  failed: boolean
  /** Its tab is showing. It stays mounted, so coming back finds it as it was. */
  active: boolean
  onRetry: () => void
  /** Opens the full request form, filled in. */
  onForm: (have: IndexRef | null, want: IndexRef) => void
  /** Opens it for a module, with the index they hold if known. */
  onStart: (code: string, have: IndexRef | null) => void
  onMine: () => void
}) => {
  const [picked, setPicked] = useState<Picked | null>(null)
  const { me } = useSwapMe(hasSignedInBefore())
  const [query, setQuery] = useState("")
  const pathname = usePathname()
  const params = useSearchParams()
  const filters: BoardFilters = { query, ...parseBoardParams(params) }
  const { levels, schools } = filters

  const semester = board?.semester ?? `${latestYear}_${latestSemester}`
  const { modules, isLoading: modulesLoading } = useAllModules()
  const { favouriteModules } = useFavourites()
  const watched = useBoundState((s) => s.watchedModules)
  const timetable = useBoundState((s) => s.timetables[s.timetableIndex])
  const planSemester = useBoundState((s) => s.planSemesters[s.timetableIndex])
  const now = useNow()

  // A plan built for another semester holds none of this board's indexes.
  const plan =
    !planSemester || planSemester === CURRENT_SEMESTER_CODE
      ? (timetable ?? {})
      : {}
  const titles = useMemo(
    () => new Map(modules.map((m) => [m.code, m.title])),
    [modules]
  )
  const context: BoardContext = {
    titles,
    schools: new Map(modules.map((m) => [m.code, m.faculty ?? ""])),
    plan,
    favourites: favouriteModules,
    watched
  }
  const groups = board ? groupBoard(board, filters, context) : []

  // Only a click opens or closes a row: searching and filtering leave it alone.
  const [open, setOpen] = useState<string[]>([])
  const filterKey = [query.trim(), levels, schools].join("|")
  const [mineLimit, setMineLimit] = useState(MINE_SHOWN)
  const [view, setView] = useState({ key: filterKey, limit: MODULES_SHOWN })
  if (view.key !== filterKey) setView({ key: filterKey, limit: MODULES_SHOWN })

  const timers = useRef<Partial<Record<Filter, number>>>({})
  useEffect(() => {
    const pending = timers.current
    return () => Object.values(pending).forEach((id) => clearTimeout(id))
  }, [])

  const resultCount = useRef(0)
  resultCount.current = groups.filter((g) => g.offers.length).length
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
  const setFilter = (filter: Filter, value: string) => {
    writeParams((next) =>
      value ? next.set(filter, value) : next.delete(filter)
    )
    clearTimeout(timers.current[filter])
    timers.current[filter] = window.setTimeout(
      () =>
        track("index_swap_browse_filtered", { filter, value: value || "all" }),
      CLICK_SETTLE_MS
    )
  }
  const clearAll = () => {
    setQuery("")
    writeParams((next) => ["level", "school"].forEach((p) => next.delete(p)))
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

  const everything = groupBoard(
    board,
    { query: "", levels: [], schools: [] },
    context
  )
  if (everything.length === 0)
    return (
      <p
        className={cn(
          cardVariants(),
          "text-muted-foreground p-5 text-center text-sm"
        )}>
        No swap requests yet.
      </p>
    )

  const boardCodes = new Set(everything.map((g) => g.code))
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

  // Filtering before the schools arrive would show the wrong results.
  const pending = schools.length > 0 && modulesLoading

  const moduleContext: ModuleContext = {
    semester,
    now,
    plan,
    requested: new Set(
      me?.signedIn
        ? me.requests
            .filter(isLive)
            .flatMap(({ wants }) => wants.map((w) => `${w.code} ${w.index}`))
        : []
    ),
    onSwap: isSwapOpen(board.phase) ? setPicked : null,
    onMine,
    onStart: (code) =>
      onStart(code, plan[code] ? { code, index: plan[code] } : null)
  }
  const mine = groups.filter((group) => group.mine)
  const others = groups.filter((group) => !group.mine)
  const shown = others.slice(0, view.limit)

  const list = (listed: Group[]) => {
    const columns = {
      planned: listed.some(({ code }) => code in plan),
      favourite: listed.some(({ code }) => favouriteModules.includes(code))
    }
    return (
      <Accordion
        type="multiple"
        value={open}
        onValueChange={setOpen}
        className="space-y-2">
        {listed.map((group) => (
          <AccordionItem
            key={group.code}
            value={group.code}
            className={cn(cardVariants(), "overflow-hidden border-b-0")}>
            {/* The icons sit in a gap the trigger leaves before its chevron,
              since a button cannot hold others. */}
            <div
              className="relative px-5"
              style={
                { "--sources": `${sourcesWidth(columns)}rem` } as CSSProperties
              }>
              <AccordionTrigger className="min-w-0 items-center gap-2 py-3 hover:no-underline [&>svg]:ml-(--sources)">
                <span className="flex min-w-0 flex-1 flex-col gap-y-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <span className="flex min-w-0 items-baseline gap-2 sm:gap-4">
                    <span className="shrink-0 font-semibold sm:w-16">
                      {group.code}
                    </span>
                    <span className="font-normal sm:truncate">
                      {titles.get(group.code)}
                    </span>
                  </span>
                  <span className="text-muted-foreground flex shrink-0 flex-wrap items-center gap-2 text-xs font-normal tabular-nums">
                    {group.wanted && (
                      <span
                        className={cn(
                          chipBase,
                          "bg-primary-subtle text-primary font-medium"
                        )}>
                        Someone wants your {group.wanted}
                      </span>
                    )}
                    <span>
                      {group.requests
                        ? students(group.requests)
                        : "No requests yet"}
                      {group.requests > 0 &&
                        now !== null &&
                        ` · ${agoLabel("posted", group.latest, now)}`}
                    </span>
                  </span>
                </span>
              </AccordionTrigger>
              <div className="absolute inset-y-0 right-10 flex items-center">
                <ModuleSources
                  code={group.code}
                  planned={group.code in plan}
                  columns={columns}
                />
              </div>
            </div>
            <AccordionContent className="pb-0">
              <BrowseModule group={group} {...moduleContext} />
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    )
  }

  return (
    <div className="space-y-6">
      <div className={TOOLBAR}>
        <SearchField
          aria-label="Search swaps by module code, title or index"
          placeholder="Search a module or index"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          wrapperClassName="w-full min-w-0 sm:w-auto sm:flex-1"
        />
        <BrowseFilters
          filters={filters}
          present={present}
          countOption={countOption}
          onFacet={(param, next) => setFilter(param, next.join(","))}
        />
      </div>
      <p aria-live="polite" className="sr-only">
        {!pending &&
          `${formatCount(groups.length)} ${groups.length === 1 ? "module" : "modules"}`}
      </p>

      {pending ? (
        <ListSkeleton />
      ) : groups.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No swap requests match your search.{" "}
          <button
            type="button"
            className={textLinkVariants({ variant: "action" })}
            onClick={clearAll}>
            Show all swaps
          </button>
        </p>
      ) : (
        <>
          {mine.length > 0 && (
            <section className="space-y-3">
              <div>
                <SectionHeading>Swaps for you</SectionHeading>
                <p className="text-muted-foreground text-sm">
                  Modules from your{" "}
                  <TextLink href="/timetable">timetable</TextLink>,{" "}
                  <TextLink href="/mods?favouritesOnly=true">
                    favourites
                  </TextLink>{" "}
                  and the ones you watch.
                </p>
              </div>
              {list(mine.slice(0, mineLimit))}
              {mine.length > mineLimit && (
                <ShowMore
                  shown={mineLimit}
                  total={mine.length}
                  onClick={() => setMineLimit((n) => n + MODULES_SHOWN)}
                />
              )}
            </section>
          )}
          {others.length > 0 && (
            <section className="space-y-3">
              <SectionHeading>
                {mine.length > 0 ? "More swaps" : "All swaps"}
              </SectionHeading>
              {list(shown)}
              {others.length > shown.length && (
                <ShowMore
                  shown={shown.length}
                  total={others.length}
                  onClick={() =>
                    setView((v) => ({ ...v, limit: v.limit + MODULES_SHOWN }))
                  }
                />
              )}
            </section>
          )}
        </>
      )}
      {picked && active && (
        <SwapDialog
          picked={picked}
          board={board}
          semester={semester}
          onClose={() => setPicked(null)}
          onForm={(...refs) => {
            setPicked(null)
            onForm(...refs)
          }}
          onMine={() => {
            setPicked(null)
            onMine()
          }}
        />
      )}
    </div>
  )
}

export default Browse
