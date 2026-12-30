"use client"

import { useRef, useState } from "react"
import { Slot } from "radix-ui"

import { useSettings } from "@/hooks/use-settings"
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from "@/components/ui/popover"
import { ResponsiveModal } from "@/components/ui/responsive-modal"

/** What a button opens: a popover beside it, or a drawer on phones. */
export function ResponsivePopover({
  trigger,
  title,
  modal,
  popover,
  drawer,
  children
}: {
  /** The button. */
  trigger: React.ReactElement
  /** The drawer's title. */
  title: string
  /** For a popover in a dialog, so its list can scroll. */
  modal?: boolean
  popover?: Omit<React.ComponentProps<typeof PopoverContent>, "children">
  drawer?: Pick<React.ComponentProps<typeof ResponsiveModal>, "nested" | "fill">
  children: (close: () => void, isMobile: boolean) => React.ReactNode
}) {
  const { isMobile } = useSettings()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLElement>(null)
  const content = children(() => setOpen(false), isMobile)

  if (isMobile)
    return (
      <>
        <Slot.Root
          ref={triggerRef}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}>
          {trigger}
        </Slot.Root>
        <ResponsiveModal
          {...drawer}
          open={open}
          onOpenChange={setOpen}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            triggerRef.current?.focus()
          }}
          title={title}>
          {content}
        </ResponsiveModal>
      </>
    )

  return (
    <Popover modal={modal} open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" {...popover}>
        {content}
      </PopoverContent>
    </Popover>
  )
}
