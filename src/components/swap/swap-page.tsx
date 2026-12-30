"use client"

import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { CircleHelp } from "lucide-react"

import {
  pushSearchParams,
  updateSearchParams,
  useSearchParams
} from "@/hooks/use-search-params"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { hasSignedInBefore, useSwapMe } from "@/hooks/use-swap-me"
import { setPageViewProperties } from "@/lib/analytics"
import { isSwapOpen } from "@/lib/swap/phase"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { NewBadge } from "@/components/new-dot"

import Browse from "./browse"
import { MySwapsSkeleton } from "./my-swaps-skeleton"
import SwapStatus from "./swap-status"
import { useNow } from "./use-now"
import {
  owesAnswer,
  parsePrefill,
  trackFormOpened,
  type Prefill
} from "./utils"

// Most visitors only browse.
const MySwaps = lazy(() => import("./my-swaps"))
const RequestDialog = lazy(() => import("./request-dialog"))
const SwapGuide = lazy(() => import("./swap-guide"))

const EMPTY: Prefill = { have: null, wants: [] }

const GUIDE_KEY = "swap-guide-seen"

type Tab = "browse" | "mine"

const tabOf = (params: URLSearchParams): Tab => {
  return params.get("tab") === "mine" ? "mine" : "browse"
}

/** The index swap page's interactive part. */
const SwapPage = () => {
  const params = useSearchParams()
  const { board, failed, refresh } = useSwapBoard()
  const tab = tabOf(params)
  // Mounted on first visit and then kept.
  const [visitedMine, setVisitedMine] = useState(false)
  if (tab === "mine" && !visitedMine) setVisitedMine(true)

  // Kept while closed, so what was filled in is there on the next open.
  const [form, setForm] = useState<{ prefill: Prefill; key: number } | null>(
    null
  )
  const [formOpen, setFormOpen] = useState(false)
  const openForm = (prefill?: Prefill) => {
    setForm((last) =>
      last && !prefill && !last.prefill.edit
        ? last
        : { prefill: prefill ?? EMPTY, key: (last?.key ?? 0) + 1 }
    )
    setFormOpen(true)
  }
  // A link from a module page opens it filled in.
  const link = [params.get("have"), ...params.getAll("want")].join(",")
  const [seenLink, setSeenLink] = useState("")
  if (link !== seenLink) {
    setSeenLink(link)
    if (link) openForm(parsePrefill(params))
  }
  useEffect(() => {
    if (link) trackFormOpened("link", parsePrefill(params).wants[0]?.code)
  }, [link]) // oxlint-disable-line react/exhaustive-deps
  const openNew = () => {
    trackFormOpened("new")
    openForm()
  }
  const closeForm = (done: boolean) => {
    setFormOpen(false)
    if (done) setForm(null)
    if (!link) return
    updateSearchParams((query) => {
      query.delete("have")
      query.delete("want")
    })
  }

  // Mounted the first time it opens, then kept.
  const [guideMounted, setGuideMounted] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const helpRef = useRef<HTMLButtonElement>(null)
  const returnToHelp = useRef(false)
  const openGuide = (fromHelp = false) => {
    returnToHelp.current = fromHelp
    setGuideMounted(true)
    setGuideOpen(true)
  }
  const closeGuide = () => {
    setGuideOpen(false)
    try {
      localStorage.setItem(GUIDE_KEY, "1")
    } catch {
      // Only a reload would show it again.
    }
  }
  // On Browse until they press Got it once, unless they came from a swap link.
  useEffect(() => {
    try {
      if (localStorage.getItem(GUIDE_KEY) !== null) return
    } catch {
      return
    }
    // `params` is still empty on the first render.
    const query = new URLSearchParams(window.location.search)
    if (tabOf(query) !== "browse") return
    if (["have", "want", "offer"].some((key) => query.has(key))) return
    openGuide()
  }, [])
  // Radix has no trigger to return focus to in a controlled modal.
  useEffect(() => {
    if (guideOpen || !returnToHelp.current) return
    returnToHelp.current = false
    helpRef.current?.focus()
  }, [guideOpen])

  useEffect(() => {
    if (board) setPageViewProperties({ swap_tab: tab, swap_phase: board.phase })
  }, [tab, board])

  // index.astro showed My swaps by itself until this caught up with the URL.
  useEffect(() => {
    if (tab === "mine") delete document.documentElement.dataset.swapTab
  }, [tab])

  // A history entry each, so the browser's back button returns to the last tab.
  const go = (next: Tab) =>
    updateSearchParams((query) => query.set("tab", next), pushSearchParams)

  const now = useNow()
  const { me } = useSwapMe(hasSignedInBefore())
  const waiting =
    now !== null && me?.signedIn
      ? me.matches.filter((m) => owesAnswer(m, now)).length
      : 0

  // From far down the board, My swaps would open scrolled past its start.
  const rootRef = useRef<HTMLDivElement>(null)
  // The module whose request My swaps opens at, until it has.
  const [target, setTarget] = useState<string | null>(null)
  const goToMine = (code: string) => {
    setTarget(code)
    go("mine")
    rootRef.current?.scrollIntoView({ block: "start" })
  }

  return (
    <Tabs
      ref={rootRef}
      value={tab}
      onValueChange={(value) => go(value as Tab)}
      className="scroll-mt-28 gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList className="grid w-full grid-cols-2 sm:w-64">
          <TabsTrigger value="browse">Browse</TabsTrigger>
          <TabsTrigger value="mine">
            My swaps
            {waiting > 0 && (
              <>
                <NewBadge className="h-4 min-w-4 px-1 tabular-nums">
                  {waiting}
                </NewBadge>
                <span className="sr-only"> waiting for your answer</span>
              </>
            )}
          </TabsTrigger>
        </TabsList>
        {/* Always here, so its row does not push the page down on a phone. The
            bar below says when requests open. */}
        <div className="flex gap-2 max-sm:w-full">
          <Button
            ref={helpRef}
            variant="secondary"
            size="icon"
            aria-label="How it works"
            onClick={() => openGuide(true)}>
            <CircleHelp />
          </Button>
          <Button
            className="max-sm:flex-1"
            disabled={!board || !isSwapOpen(board.phase)}
            onClick={openNew}>
            New swap request
          </Button>
        </div>
      </div>
      <TabsContent
        value="browse"
        forceMount
        className="space-y-6 data-[state=inactive]:hidden [[data-swap-tab=mine]_&]:hidden">
        <SwapStatus board={board} failed={failed} />
        <Browse
          board={board}
          failed={failed}
          active={tab === "browse"}
          onRetry={refresh}
          onForm={(have, want) => openForm({ have, wants: [want] })}
          onStart={(code, have) => {
            trackFormOpened("module", code)
            openForm({ code, have, wants: [] })
          }}
          onMine={goToMine}
          onNew={openNew}
        />
      </TabsContent>
      <TabsContent
        value="mine"
        forceMount
        className="data-[state=inactive]:hidden [[data-swap-tab=mine]_&]:block!">
        {visitedMine ? (
          <Suspense fallback={<MySwapsSkeleton />}>
            <MySwaps
              board={board}
              boardFailed={failed}
              requesting={formOpen}
              target={tab === "mine" ? target : null}
              onTargetShown={() => setTarget(null)}
              onEdit={(request) => {
                trackFormOpened("edit", request.have.code)
                openForm({
                  have: request.have,
                  wants: request.wants.map(({ code, index }) => ({
                    code,
                    index
                  })),
                  edit: request.id
                })
              }}
            />
          </Suspense>
        ) : (
          <MySwapsSkeleton />
        )}
      </TabsContent>
      {guideMounted && (
        <Suspense fallback={null}>
          <SwapGuide board={board} open={guideOpen} onClose={closeGuide} />
        </Suspense>
      )}
      {form && (
        <Suspense fallback={null}>
          <RequestDialog
            key={form.key}
            open={formOpen}
            prefill={form.prefill}
            board={board}
            boardFailed={failed}
            onMine={
              tab === "mine"
                ? undefined
                : (code) => {
                    closeForm(true)
                    goToMine(code)
                  }
            }
            onClose={closeForm}
          />
        </Suspense>
      )}
    </Tabs>
  )
}

export default SwapPage
