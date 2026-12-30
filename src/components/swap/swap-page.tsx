"use client"

import { lazy, Suspense, useEffect, useRef, useState } from "react"

import {
  pushSearchParams,
  updateSearchParams,
  useSearchParams
} from "@/hooks/use-search-params"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { setPageViewProperties } from "@/lib/analytics"
import { isSwapOpen } from "@/lib/swap/phase"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolSteps } from "@/components/tools/tool-steps"

import Browse from "./browse"
import { MySwapsSkeleton } from "./my-swaps-skeleton"
import SwapStatus from "./swap-status"
import { parsePrefill, type Prefill } from "./utils"

// Most visitors only browse.
const MySwaps = lazy(() => import("./my-swaps"))
const RequestDialog = lazy(() => import("./request-dialog"))

const EMPTY: Prefill = { have: null, wants: [] }

const STEPS = [
  {
    title: "Say what you have and want",
    body: "Sign in with your NTU email and pick your indexes."
  },
  {
    title: "We find your match",
    body: "Someone who has what you want and wants what you have."
  },
  {
    title: "Swap in STARS",
    body: "You both accept, get each other's contact and swap in STARS."
  }
]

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
      last && !prefill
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
  const closeForm = (done: boolean) => {
    setFormOpen(false)
    if (done) setForm(null)
    if (!link) return
    updateSearchParams((query) => {
      query.delete("have")
      query.delete("want")
    })
  }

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
          <TabsTrigger value="mine">My swaps</TabsTrigger>
        </TabsList>
        {/* Always here, so its row does not push the page down on a phone. The
            bar below says when requests open. */}
        <Button
          className="max-sm:w-full"
          disabled={!board || !isSwapOpen(board.phase)}
          onClick={() => openForm()}>
          New swap request
        </Button>
      </div>
      <TabsContent
        value="browse"
        forceMount
        className="space-y-6 data-[state=inactive]:hidden [[data-swap-tab=mine]_&]:hidden">
        <SwapStatus board={board} failed={failed}>
          {/* Someone who has signed in knows; index.astro marks them before
              the first paint, so nothing jumps. */}
          <div className="[[data-swap-returning]_&]:hidden">
            <ToolSteps steps={STEPS} compact />
          </div>
        </SwapStatus>
        <Browse
          board={board}
          failed={failed}
          active={tab === "browse"}
          onRetry={refresh}
          onForm={(have, want) => openForm({ have, wants: [want] })}
          onStart={(code, have) => openForm({ code, have, wants: [] })}
          onMine={goToMine}
          onNew={() => openForm()}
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
            />
          </Suspense>
        ) : (
          <MySwapsSkeleton />
        )}
      </TabsContent>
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
