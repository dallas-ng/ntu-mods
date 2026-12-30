"use client"

import { useRef } from "react"

import { track } from "@/lib/analytics"
import { BASE_URL } from "@/lib/constants"
import { shareImage, sharePath, type SharedSwap } from "@/lib/swap/share"
import type { MyRequest } from "@/lib/swap/types"
import { buttonVariants } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { ModalSection } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"

import { orList } from "./utils"

const sharedOf = ({ have, wants }: MyRequest): SharedSwap => ({
  have,
  wants: wants.map(({ index }) => index)
})

/** The ways to post a request elsewhere. */
export const ShareButtons = ({ request }: { request: MyRequest }) => {
  const shared = sharedOf(request)
  const { code, index } = shared.have
  const wanted = orList(shared.wants)
  const url = `${BASE_URL}${sharePath(shared)}`
  const message = `I have ${code} index ${index} and want ${wanted}. Swap with me on NTUMods.`
  const title = `[Swap] ${code}: have ${index}, want ${wanted}`

  // Pressing the same one again is not another share.
  const used = useRef(new Set<string>())
  const trackShare = (method: "telegram" | "reddit" | "copy") => {
    if (used.current.has(method)) return
    used.current.add(method)
    track("index_swap_shared", { method, module_code: code })
  }
  const link = (label: string, method: "telegram" | "reddit", href: string) => (
    <a
      className={buttonVariants({ variant: "outline" })}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackShare(method)}>
      {label}
    </a>
  )
  return (
    <div className="grid grid-cols-3 gap-2">
      {link(
        "Telegram",
        "telegram",
        `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(message)}`
      )}
      {link(
        "Reddit",
        "reddit",
        `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}`
      )}
      <CopyButton
        label="Copy link"
        size="default"
        variant="outline"
        value={url}
        onCopied={() => trackShare("copy")}
      />
    </div>
  )
}

/** Shares a request from My swaps, with the picture others will see. */
export const ShareDialog = ({
  request,
  onClose
}: {
  request: MyRequest
  onClose: () => void
}) => (
  <ResponsiveModal
    open
    onOpenChange={(open) => !open && onClose()}
    nested={false}
    title="Share your swap"
    description="Anyone with the link can see the indexes. Your name and email are not shown."
    showDescription
    className="sm:max-w-md">
    <div className="space-y-4">
      <ModalSection title="Preview">
        <img
          src={shareImage(sharedOf(request))}
          alt={`${request.have.code} ${request.have.index} for ${orList(request.wants.map(({ index }) => index))}`}
          width={1200}
          height={630}
          className="bg-muted h-auto w-full rounded-lg"
        />
      </ModalSection>
      <ShareButtons request={request} />
    </div>
  </ResponsiveModal>
)
