"use client"

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"

import { pushSearchParams, useSearchParams } from "@/hooks/use-search-params"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { setPageViewProperties } from "@/lib/analytics"
import { SWAP_PATH } from "@/lib/swap/config"
import { isSwapOpen } from "@/lib/swap/phase"
import type { IndexRef } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolSteps } from "@/components/tools/tool-steps"

import Browse from "./browse"
import SwapStatus from "./swap-status"
import { parsePrefill, type Prefill } from "./utils"

// Most visitors only browse.
const MySwaps = lazy(() => import("./my-swaps"))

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
    body: "You both accept, get each other's email and swap in STARS."
  }
]

type Tab = "browse" | "mine"

const tabOf = (params: URLSearchParams): Tab => {
  const tab = params.get("tab")
  if (tab === "mine" || tab === "browse") return tab
  return params.has("have") || params.has("want") ? "mine" : "browse"
}

/** The index swap page's interactive part. */
const SwapPage = () => {
  const params = useSearchParams()
  const { board, failed, refresh } = useSwapBoard()
  const tab = tabOf(params)
  // Mounted on first visit and then kept, so a half-filled form survives.
  const [visitedMine, setVisitedMine] = useState(false)
  if (tab === "mine" && !visitedMine) setVisitedMine(true)

  const have = params.get("have")
  const wants = params.getAll("want").join(",")
  const prefill: Prefill = useMemo(
    () => parsePrefill(params),
    [have, wants] // eslint-disable-line react-hooks/exhaustive-deps
  )
  // A new nonce refills the form; clearing the URL after posting does not.
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    if (have || wants) setNonce((n) => n + 1)
  }, [have, wants])

  // Asked for with the button, so the form opens even beside other requests.
  const [asked, setAsked] = useState(0)

  useEffect(() => {
    if (board) setPageViewProperties({ swap_tab: tab, swap_phase: board.phase })
  }, [tab, board])

  // A history entry each, so the browser's back button returns to the last tab.
  const go = (next: Tab, refs?: { have: IndexRef | null; want: IndexRef }) => {
    const query = new URLSearchParams(window.location.search)
    query.set("tab", next)
    if (refs) {
      if (refs.have) query.set("have", `${refs.have.code}:${refs.have.index}`)
      else query.delete("have")
      query.set("want", `${refs.want.code}:${refs.want.index}`)
    }
    pushSearchParams(
      SWAP_PATH,
      query.toString().replace(/%3A/g, ":").replace(/%2C/g, ",")
    )
  }

  // From far down the board, My swaps would open scrolled past its start.
  const rootRef = useRef<HTMLDivElement>(null)
  const toTop = () => rootRef.current?.scrollIntoView({ block: "start" })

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
        {tab === "browse" && board && isSwapOpen(board.phase) && (
          <Button
            className="max-sm:w-full"
            onClick={() => {
              setAsked((n) => n + 1)
              go("mine")
            }}>
            New swap request
          </Button>
        )}
      </div>
      <TabsContent
        value="browse"
        forceMount
        className="space-y-6 data-[state=inactive]:hidden">
        <SwapStatus board={board} failed={failed}>
          <ToolSteps steps={STEPS} compact />
        </SwapStatus>
        <Browse
          board={board}
          failed={failed}
          active={tab === "browse"}
          onRetry={() => void refresh()}
          onForm={(haveRef, want) => {
            go("mine", { have: haveRef, want })
            toTop()
          }}
          onMine={() => {
            go("mine")
            toTop()
          }}
        />
      </TabsContent>
      <TabsContent
        value="mine"
        forceMount
        className="data-[state=inactive]:hidden">
        {visitedMine && (
          <Suspense fallback={<Skeleton className="h-40 w-full rounded-2xl" />}>
            <MySwaps
              board={board}
              boardFailed={failed}
              active={tab === "mine"}
              prefill={prefill}
              prefillNonce={nonce}
              asked={asked}
            />
          </Suspense>
        )}
      </TabsContent>
    </Tabs>
  )
}

export default SwapPage
