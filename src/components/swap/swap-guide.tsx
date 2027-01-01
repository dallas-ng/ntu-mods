"use client"

import { useRef } from "react"

import { sgtDay, singaporeDateParts } from "@/lib/singapore-time"
import type { SwapBoard } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ModalFooter } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { ExternalLinkIcon, TextLink } from "@/components/ui/text-link"
import SwapVideo from "@/components/swap/swap-video"
import { ToolSteps } from "@/components/tools/tool-steps"

const steps = (board: SwapBoard | null) => [
  {
    title: "Post your index",
    body: "Pick yours, then the times or indexes you want."
  },
  {
    title: "Get matched",
    body: "We email you a match or a vacancy."
  },
  {
    title: "Swap in the add/drop period",
    body: (
      <>
        You both accept, then swap in STARS
        {board?.addDropAt && board.phase !== "add_drop" ? (
          <>
            {" "}
            from{" "}
            <time dateTime={singaporeDateParts(new Date(board.addDropAt)).iso}>
              {sgtDay(board.addDropAt)}
            </time>
          </>
        ) : null}
        . Never share your password.
      </>
    )
  }
]

/** How Index Marketplace works, for someone new or reopening it. */
const SwapGuide = ({
  board,
  open,
  onClose
}: {
  board: SwapBoard | null
  open: boolean
  onClose: (readArticle: boolean) => void
}) => {
  const readArticle = useRef(false)
  const close = () => onClose(readArticle.current)
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => !next && close()}
      // Read to the end once: only Got it closes it.
      blocking
      nested={false}
      focusPanel
      title="How Index Marketplace works"
      description="Swap your index with a student who wants it."
      className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl lg:max-w-5xl"
      footer={
        <ModalFooter className="flex-row items-center justify-between sm:justify-between">
          {/* A new tab, so the guide stays open where they left it. */}
          <TextLink
            href="/articles/ntu-swap-index"
            target="_blank"
            rel="noopener"
            onClick={() => {
              readArticle.current = true
            }}
            className="inline-flex items-center gap-1 text-sm">
            Read the full guide
            <ExternalLinkIcon className="text-current" />
          </TextLink>
          <Button onClick={close}>Got it</Button>
        </ModalFooter>
      }>
      {/* Beside the video where there is room, and on a short phone the video
        gives way, so nothing needs scrolling. */}
      <div className="grid gap-4 lg:grid-cols-[1.9fr_1fr] lg:items-center lg:gap-6">
        <SwapVideo className="mx-auto max-md:max-w-[calc((100svh-30rem)*16/9)] max-md:min-w-56" />
        <ToolSteps compact steps={steps(board)} />
      </div>
    </ResponsiveModal>
  )
}

export default SwapGuide
