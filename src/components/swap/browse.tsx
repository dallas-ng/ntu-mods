"use client"

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeftRight, Calendar, CalendarOff } from "lucide-react"

import { useAllModules } from "@/hooks/use-all-modules"
import { useCurrentPlan } from "@/hooks/use-current-plan"
import { updateSearchParams, useSearchParams } from "@/hooks/use-search-params"
import { hasSignedInBefore, useSwapMe } from "@/hooks/use-swap-me"
import { track } from "@/lib/analytics"
import { formatCount } from "@/lib/format"
import { searchModules } from "@/lib/module-search"
import { getModuleLevel } from "@/lib/module-code"
import { CURRENT_SEM } from "@/lib/semester-terms"
import {
  groupBoard,
  parseBoardParams,
  type BoardContext,
  type BoardFilters,
  type Group
} from "@/lib/swap/board-view"
import { isSwapOpen } from "@/lib/swap/phase"
import { wantedIndexes } from "@/lib/swap/choices"
import { parseShared } from "@/lib/swap/share"
import type { IndexRef, SwapBoard } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { useBoundState } from "@/state/bound.state"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { SearchField } from "@/components/ui/search-field"
import { Skeleton } from "@/components/ui/skeleton"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from "@/components/ui/tooltip"
import { SectionHeading } from "@/components/header"
import type { FacetKey } from "@/components/mods/mods-filter-shared"
import ShowMore from "@/components/mods/show-more"

import BrowseFilters from "./browse-filters"
import { LoadError } from "./form-parts"
import BrowseModule, { type ModuleContext } from "./browse-module"
import { YoursChip } from "./yours-chip"
import type { Picked } from "./swap-dialog"
import { useNow } from "./use-now"
import { agoLabel, isLive, sameIndex, students, trackFormOpened } from "./utils"
import WatchButton, { PlannedMark } from "./watch-button"

const SwapDialog = lazy(() => import("./swap-dialog"))

const MODULES_SHOWN = 20
const MINE_SHOWN = 10
const SEARCH_SETTLE_MS = 1000
const CLICK_SETTLE_MS = 800

/** Search on its own line on phones, everything on one from sm. */
const TOOLBAR = "flex flex-wrap items-center gap-2"

type Filter = "level" | "school" | "timetable"

const NO_FILTERS: BoardFilters = { query: "", levels: [], schools: [] }

const BrowseSkeleton = () => (
  <div
    className="space-y-6"
    data-loading
    role="status"
    aria-label="Loading swaps">
    <div className={TOOLBAR}>
      <Skeleton className="h-9 w-full sm:w-auto sm:flex-1" />
      <Skeleton className="h-8 w-20 rounded-full" />
      <Skeleton className="h-8 w-24 rounded-full" />
    </div>
    <div className="space-y-3">
      <div className="flex h-7 items-center">
        <Skeleton className="h-5 w-32" />
      </div>
      <div className="space-y-2">
        {Array.from({ length: 8 }, (_, i) => (
          <div
            key={i}
            className={cn(
              cardVariants(),
              "flex items-center gap-4 py-3 pr-14 pl-5"
            )}>
            <div className="min-w-0 flex-1">
              <div className="flex h-5 items-center sm:hidden">
                <Skeleton className="h-4 w-16" />
              </div>
              <div className="flex h-5 items-center max-sm:mt-0.5 max-sm:mb-1.5">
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
  onMine,
  onNew
}: {
  board: SwapBoard | null
  failed: boolean
  /** Its tab is showing. It stays mounted, so coming back finds it as it was. */
  active: boolean
  onRetry: () => Promise<void>
  /** Opens the full request form, filled in. */
  onForm: (have: IndexRef | null, want: IndexRef) => void
  /** Opens it for a module, with the index they hold if known. */
  onStart: (code: string, have: IndexRef | null) => void
  /** Opens My swaps at their request for a module. */
  onMine: (code: string) => void
  /** Opens the empty request form. */
  onNew: () => void
}) => {
  const [picked, setPicked] = useState<Picked | null>(null)
  const [known] = useState(hasSignedInBefore)
  const { me, failed: meFailed } = useSwapMe(known)
  const [query, setQuery] = useState("")
  const params = useSearchParams()
  const filters = useMemo(
    (): BoardFilters => ({ query, ...parseBoardParams(params) }),
    [query, params]
  )
  const { levels, schools } = filters

  const semester = board?.semester ?? CURRENT_SEM
  const { modules, isLoading: modulesLoading } = useAllModules()
  const watched = useBoundState((s) => s.watchedModules)
  const fromTimetable = useBoundState((s) => s.swapsFromTimetable)
  const setFromTimetable = useBoundState((s) => s.setSwapsFromTimetable)
  const now = useNow()

  const plan = useCurrentPlan()
  const context = useMemo(
    (): BoardContext => ({
      titles: new Map(modules.map((m) => [m.code, m.title])),
      schools: new Map(modules.map((m) => [m.code, m.faculty ?? ""])),
      plan,
      watched,
      fromTimetable,
      swappable: new Set(
        modules
          .filter((m) => m.isCurrentSemester && !m.oneIndex)
          .map((m) => m.code)
      )
    }),
    [modules, plan, watched, fromTimetable]
  )
  const everything = useMemo(
    () => (board ? groupBoard(board, NO_FILTERS, context) : []),
    [board, context]
  )
  const groups = useMemo(
    () =>
      board &&
      (filters.query || filters.levels.length || filters.schools.length)
        ? groupBoard(board, filters, context)
        : everything,
    [board, filters, context, everything]
  )
  const suggestions = useMemo(() => {
    const q = query.trim()
    if (
      q.length < 2 ||
      !board ||
      !isSwapOpen(board.phase) ||
      filters.levels.length > 0 ||
      filters.schools.length > 0
    )
      return []
    const listed = new Set(groups.map(({ code }) => code))
    const candidates = modules.filter(
      (m) => context.swappable.has(m.code) && !listed.has(m.code)
    )
    return searchModules(candidates, q)
      .results.slice(0, 3)
      .map((m): Group => ({
        code: m.code,
        offers: [],
        taken: [],
        requests: 0,
        latest: 0,
        mine: false,
        wanted: null
      }))
  }, [query, filters, board, modules, context, groups])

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

  const trackFilter = (filter: Filter, value: string) => {
    clearTimeout(timers.current[filter])
    timers.current[filter] = window.setTimeout(
      () => track("index_swap_browse_filtered", { filter, value }),
      CLICK_SETTLE_MS
    )
  }
  const setFilter = (filter: "level" | "school", value: string) => {
    updateSearchParams((next) =>
      value ? next.set(filter, value) : next.delete(filter)
    )
    trackFilter(filter, value || "all")
  }
  const clearAll = () => {
    setQuery("")
    updateSearchParams((next) =>
      ["level", "school"].forEach((p) => next.delete(p))
    )
  }

  // Someone came from a link another student shared. Once: it leaves the address
  // as it opens, so going back or reloading does not ask again.
  const checking = known && !me && !meFailed
  useEffect(() => {
    if (!params.has("offer") || !board || checking) return
    const shared = parseShared(params)
    updateSearchParams((next) => {
      next.delete("offer")
      next.delete("for")
    })
    if (!shared || !isSwapOpen(board.phase)) return
    const { have: want } = shared
    const options = wantedIndexes(shared.wants)
    const theirs = me?.signedIn
      ? me.requests.some(
          (r) =>
            isLive(r) && [r.have, ...r.wants].some((i) => sameIndex(i, want))
        )
      : false
    if (theirs) return onMine(want.code)
    trackFormOpened("share", want.code)
    const have = options.includes(plan[want.code])
      ? { code: want.code, index: plan[want.code] }
      : null
    // The dialog is over a list, and there is none before the first swap.
    if (board.offers.length) setPicked({ want, have, options })
    else onForm(have, want)
  }, [params, board, checking]) // oxlint-disable-line react/exhaustive-deps

  // Without the modules, rows have no titles and some of theirs are missing.
  if (!board || modulesLoading)
    return failed && !board ? (
      <LoadError what="swaps" onRetry={onRetry} />
    ) : (
      <BrowseSkeleton />
    )

  const empty = board.offers.length === 0

  const present = {
    moduleLevel: new Set(everything.map(({ code }) => getModuleLevel(code))),
    moduleFaculty: new Set(
      everything.map(({ code }) => context.schools.get(code) ?? "")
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

  const live = me?.signedIn ? me.requests.filter(isLive) : []
  const posted = new Map(live.map(({ have }) => [have.code, have.index]))
  const held = (code: string) =>
    plan[code] ? { code, index: plan[code] } : null
  const moduleContext: ModuleContext = {
    semester,
    now,
    plan,
    posted,
    requested: new Set(
      live.flatMap(({ wants }) => wants.map((w) => `${w.code} ${w.index}`))
    ),
    onSwap: isSwapOpen(board.phase)
      ? (next) => {
          trackFormOpened("swap", next.want.code)
          setPicked(next)
        }
      : null,
    onMine,
    onStart: (code) => onStart(code, held(code)),
    onWant: (want) => {
      trackFormOpened("all_indexes", want.code)
      const have = held(want.code)
      onForm(have?.index === want.index ? null : have, want)
    }
  }
  const mine = groups.filter((group) => group.mine)
  const others = groups.filter((group) => !group.mine)
  const shown = others.slice(0, view.limit)

  const list = (listed: Group[]) => (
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
          {/* The watch button sits in a gap the trigger leaves before its chevron,
              since a button cannot hold another. On phones both sit on the
              code's line, so the title has the whole width. */}
          <div className="hover:bg-accent relative px-5 transition-colors">
            <AccordionTrigger className="min-w-0 items-center gap-2 py-3 hover:no-underline max-sm:[&>svg]:absolute max-sm:[&>svg]:top-3 max-sm:[&>svg]:right-5 sm:[&>svg]:ml-9">
              <span className="flex min-w-0 flex-1 flex-col gap-y-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span className="flex min-w-0 gap-x-4 gap-y-0.5 max-sm:flex-col sm:items-baseline">
                  <span className="shrink-0 font-semibold sm:w-16">
                    {group.code}
                    {/* By the code on phones, where a title can take two lines. */}
                    {group.code in plan && (
                      <PlannedMark className="sm:hidden" />
                    )}
                  </span>
                  <span className="max-sm:text-muted-foreground font-normal max-sm:text-balance">
                    {context.titles.get(group.code)}
                    {group.code in plan && (
                      <PlannedMark className="max-sm:hidden" />
                    )}
                  </span>
                </span>
                <span className="text-muted-foreground flex shrink-0 flex-wrap items-center gap-2 text-xs font-normal tabular-nums">
                  {/* Open, its rows say so themselves. */}
                  {group.wanted && !open.includes(group.code) && (
                    <YoursChip>Someone wants your {group.wanted}</YoursChip>
                  )}
                  <span>
                    {group.requests
                      ? students(group.requests)
                      : posted.has(group.code)
                        ? "You posted"
                        : "No requests yet"}
                    {group.requests > 0 &&
                      now !== null &&
                      ` · ${agoLabel("posted", group.latest, now)}`}
                  </span>
                </span>
              </span>
            </AccordionTrigger>
            <div className="absolute top-1 right-10 flex items-center sm:inset-y-0">
              <WatchButton code={group.code} />
            </div>
          </div>
          <AccordionContent className="pb-0">
            <BrowseModule group={group} {...moduleContext} />
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )

  const hasPlan = Object.keys(plan).some(
    (code) =>
      context.swappable.has(code) ||
      everything.some((group) => group.code === code)
  )
  // Turned off with nothing watched, it stays so that it can be turned back on.
  const onlyToggle =
    hasPlan && !fromTimetable && !everything.some((group) => group.mine)

  const forYou = (title: string, listed: Group[]) =>
    (listed.length > 0 || onlyToggle) && (
      <section className="space-y-3">
        {/* On phones the toggle is on the heading's line, so the text below has
            the whole width. */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 max-sm:gap-y-2">
          <SectionHeading className="self-center">{title}</SectionHeading>
          <p className="text-muted-foreground text-sm max-sm:col-span-2 sm:col-start-1">
            {onlyToggle ? (
              "You aren't watching any modules. Select the eye on a module to keep it here."
            ) : fromTimetable ? (
              <>
                Modules in your <TextLink href="/timetable">timetable</TextLink>{" "}
                and the ones you watch.
              </>
            ) : (
              "Modules you watch."
            )}
          </p>
          {hasPlan && (
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* Not data-state, which the tooltip sets on it too. */}
                  <Button
                    variant={fromTimetable ? "secondary" : "ghost"}
                    size="icon"
                    aria-label="Timetable modules"
                    aria-pressed={fromTimetable}
                    className="col-start-2 row-start-1 sm:row-end-3 sm:self-end"
                    onClick={() => {
                      setFromTimetable(!fromTimetable)
                      trackFilter("timetable", fromTimetable ? "off" : "on")
                    }}>
                    {fromTimetable ? <Calendar /> : <CalendarOff />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  collisionPadding={8}
                  className="max-w-56 text-center">
                  {fromTimetable
                    ? "Showing modules in your timetable. Select to hide them."
                    : "Modules in your timetable are hidden. Select to show them."}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
        </div>
        {list(listed.slice(0, mineLimit))}
        {listed.length > mineLimit && (
          <ShowMore
            shown={mineLimit}
            total={listed.length}
            onClick={() => setMineLimit((n) => n + MODULES_SHOWN)}
          />
        )}
      </section>
    )

  if (empty && !isSwapOpen(board.phase))
    return (
      <p className={cn(cardVariants(), "text-muted-foreground p-5 text-sm")}>
        No swap requests yet.
      </p>
    )

  // They posted it and the cached board does not have it yet.
  if (empty && posted.size > 0)
    return (
      <div className="space-y-6">
        <p className={cn(cardVariants(), "text-muted-foreground p-5 text-sm")}>
          Your request is posted. It shows here within a minute.
        </p>
        {forYou("Your modules", everything)}
      </div>
    )

  if (empty)
    return (
      <section
        className={cn(
          cardVariants(),
          "flex flex-col items-center gap-5 px-5 py-12 text-center sm:py-16"
        )}>
        <span className="bg-primary text-primary-foreground grid size-12 place-items-center rounded-full">
          <ArrowLeftRight aria-hidden="true" className="size-5" />
        </span>
        <div className="space-y-2">
          <SectionHeading>Be the first to post a swap</SectionHeading>
          <p className="text-muted-foreground mx-auto max-w-md text-balance">
            Post the index you have and the ones you want. We email you when
            there is a match.
          </p>
        </div>
        <Button size="lg" className="max-sm:w-full" onClick={onNew}>
          New swap request
        </Button>
      </section>
    )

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
        {`${formatCount(groups.length)} ${groups.length === 1 ? "module" : "modules"}`}
      </p>

      {groups.length === 0 && suggestions.length === 0 ? (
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
          {forYou("Swaps for you", mine)}
          {others.length > 0 && (
            <section className="space-y-3">
              <SectionHeading>
                {mine.length > 0 || onlyToggle ? "More swaps" : "All swaps"}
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
          {suggestions.length > 0 && (
            <section className="space-y-3">
              <SectionHeading>No swaps yet</SectionHeading>
              {list(suggestions)}
            </section>
          )}
        </>
      )}
      {picked && active && (
        <Suspense fallback={null}>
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
              onMine(picked.want.code)
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

export default Browse
