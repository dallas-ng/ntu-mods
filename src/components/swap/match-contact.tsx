"use client"

import { useRef } from "react"

import { swapLabel } from "@/lib/swap/share"
import { track } from "@/lib/analytics"
import { useSwapMe } from "@/hooks/use-swap-me"
import type { IndexRef, MatchContact as Contact } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"

/** The other student's details, while both have accepted. */
export const MatchContact = ({
  contact,
  give,
  get,
  primary = false,
  className
}: {
  contact: Contact
  give: IndexRef
  get: IndexRef
  /** Writing to them is the main thing to do here. */
  primary?: boolean
  className?: string
}) => {
  const { me } = useSwapMe()
  const { name, telegram, email } = contact
  // Only the first: it says that they got in touch, not how many times.
  const used = useRef(false)
  const trackUse = (method: "copy" | "email" | "telegram") => {
    if (used.current) return
    used.current = true
    track("index_swap_contact_used", { method })
  }
  const subject = encodeURIComponent(
    `Index Marketplace: ${swapLabel(give, get)}`
  )
  // From their side of the swap too, so neither has to work out who has what.
  const text = encodeURIComponent(
    `Hi! We matched on Index Marketplace (NTUMods). I have ${give.code} ${give.index} and you have ${get.index}. When can we swap?`
  )
  const shown = telegram ? `@${telegram}` : email!
  return (
    <div className={cn("bg-background space-y-2 rounded-lg p-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm break-all">
          {name && <span className="block font-medium">{name}</span>}
          {shown}
        </p>
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          <CopyButton
            label
            size="sm"
            value={shown}
            variant="outline"
            onCopied={() => trackUse("copy")}
          />
          <a
            className={buttonVariants({
              variant: primary ? "default" : "outline",
              size: "sm"
            })}
            onClick={() => trackUse(telegram ? "telegram" : "email")}
            {...(telegram
              ? {
                  href: `https://t.me/${telegram}?text=${text}`,
                  target: "_blank",
                  rel: "noopener noreferrer"
                }
              : { href: `mailto:${email}?subject=${subject}&body=${text}` })}>
            {telegram ? "Message on Telegram" : "Email them"}
          </a>
        </div>
      </div>
      {email && me?.signedIn && me.telegram && (
        <p className="text-muted-foreground text-xs">
          They have your Telegram username, not your email. Emailing them shows
          it to them.
        </p>
      )}
    </div>
  )
}
