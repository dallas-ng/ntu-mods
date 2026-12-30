"use client"

import { useState } from "react"
import { Info } from "lucide-react"

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from "@/components/ui/tooltip"

// Small "i" after a title: hover says what it is for. With `tap` it is a button
// that a tap or the keyboard opens too, so not for inside another button.
const InfoTip = ({
  title,
  tap,
  children
}: {
  title?: string
  tap?: boolean
  children: React.ReactNode
}) => {
  const [open, setOpen] = useState(false)
  const Trigger = tap ? "button" : "span"
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <Trigger
            {...(tap
              ? {
                  type: "button",
                  // The tooltip itself closes on a click.
                  onClick: (event: React.MouseEvent) => {
                    event.preventDefault()
                    setOpen(true)
                  }
                }
              : { role: "img" })}
            aria-label={title ? `About ${title}` : "More information"}
            className="text-muted-foreground hover:text-foreground pointer-events-auto ml-1.5 inline-flex cursor-help transition-colors">
            <Info className="size-3" />
          </Trigger>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-56 text-center">
          {title && <p className="font-medium">{title}</p>}
          <p className="text-xs opacity-80">{children}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export default InfoTip
