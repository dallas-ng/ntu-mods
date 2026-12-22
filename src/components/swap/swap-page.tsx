"use client"

import { lazy, Suspense, useEffect, useMemo, useState } from "react"

import { useSearchParams, replaceSearchParams } from "@/hooks/use-search-params"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { setPageViewProperties } from "@/lib/analytics"
import { SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

import Browse from "./browse"
import { parsePrefill, phaseCopy, type Prefill } from "./utils"

// Most visitors only browse.
const MySwaps = lazy(() => import("./my-swaps"))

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

  useEffect(() => {
    if (board) setPageViewProperties({ swap_tab: tab, swap_phase: board.phase })
  }, [tab, board])

  const go = (next: Tab, refs?: { have: IndexRef; want: IndexRef }) => {
    const query = new URLSearchParams(window.location.search)
    query.set("tab", next)
    if (refs) {
      query.set("have", `${refs.have.code}:${refs.have.index}`)
      query.set("want", `${refs.want.code}:${refs.want.index}`)
    }
    replaceSearchParams(SWAP_PATH, query.toString().replace(/%3A/g, ":"))
  }

  return (
    <div className="space-y-4">
      {board ? (
        <Alert role="status">
          <AlertDescription>{phaseCopy(board.phase, board)}</AlertDescription>
        </Alert>
      ) : (
        !failed && <Skeleton className="h-11 w-full rounded-lg" />
      )}
      <Tabs
        value={tab}
        onValueChange={(value) => go(value as Tab)}
        className="gap-4">
        <TabsList className="grid w-full grid-cols-2 sm:w-64">
          <TabsTrigger value="browse">Browse</TabsTrigger>
          <TabsTrigger value="mine">My swaps</TabsTrigger>
        </TabsList>
        <TabsContent value="browse">
          <Browse
            board={board}
            failed={failed}
            onRetry={() => void refresh()}
            onHave={(haveRef, want) => go("mine", { have: haveRef, want })}
            onPost={() => go("mine")}
          />
        </TabsContent>
        <TabsContent
          value="mine"
          forceMount
          className="data-[state=inactive]:hidden">
          {visitedMine && (
            <Suspense
              fallback={<Skeleton className="h-40 w-full rounded-2xl" />}>
              <MySwaps
                board={board}
                boardFailed={failed}
                prefill={prefill}
                prefillNonce={nonce}
              />
            </Suspense>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

export default SwapPage
