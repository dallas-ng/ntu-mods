"use client"

import { useEffect, useRef, useState } from "react"

import type { IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from "@/components/ui/popover"

import { IndexClasses } from "./index-row"

const OPEN_MS = 150
/** Shorter, so moving along a row never shows two. Long enough to reach it. */
const CLOSE_MS = 100

/**
 * An index number, or indexes at one time, that shows its classes, beside the
 * student's own index when we know it. Opens on hover, and by a tap or the
 * keyboard.
 */
const IndexPeek = ({
  code,
  index,
  semester,
  indexes = [index],
  mine,
  className,
  children
}: IndexRef & {
  semester: string
  /** Every index it stands for, when more than one. */
  indexes?: string[]
  /** The student's own index of this module. */
  mine?: string
  className?: string
  /** What it says, if not the index. */
  children?: string
}) => {
  const name = `${code} ${indexes.length > 1 ? children : index}`
  const [open, setOpen] = useState(false)
  const hovered = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const enter = (event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") return
    clearTimeout(timer.current)
    if (open) return
    timer.current = setTimeout(() => {
      hovered.current = true
      setOpen(true)
    }, OPEN_MS)
  }
  const leave = (event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") return
    clearTimeout(timer.current)
    // Opened by a click or key: it stays until closed the same way.
    if (hovered.current)
      timer.current = setTimeout(() => setOpen(false), CLOSE_MS)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        clearTimeout(timer.current)
        if (next) hovered.current = false
        setOpen(next)
      }}>
      <PopoverTrigger
        aria-label={`Classes of ${name}`}
        className={cn(
          "bg-background hover:bg-background dark:bg-accent dark:hover:bg-input data-[state=open]:ring-ring/50 focus-visible:ring-ring/50 rounded-md px-2 py-0.5 tabular-nums transition-[background-color,box-shadow] outline-none hover:shadow-sm focus-visible:ring-[3px] data-[state=open]:ring-2",
          className
        )}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onClick={(event) => {
          // Already showing from the hover: a click keeps it, not closes it.
          if (!open || !hovered.current) return
          event.preventDefault()
          hovered.current = false
        }}>
        {children ?? index}
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        align="start"
        collisionPadding={8}
        aria-label={`Classes of ${name}`}
        className="w-60 space-y-3 p-3 text-sm"
        onPointerEnter={() => clearTimeout(timer.current)}
        onPointerLeave={leave}
        // A hover must not move focus. Otherwise the card takes it, not its
        // first class, whose tooltip would open.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (!hovered.current) contentRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => hovered.current && event.preventDefault()}>
        {indexes.length > 1 ? (
          // Named one by one, they can be at different times.
          <ul className="max-h-72 space-y-2 overflow-y-auto">
            {indexes.map((each) => (
              <li key={each}>
                <Classes title={each} index={each} {...{ code, semester }} />
              </li>
            ))}
          </ul>
        ) : (
          <Classes title={index} {...{ code, index, semester }} />
        )}
        {mine && mine !== index && (
          <div className="border-t pt-3">
            <Classes
              title={`Yours, ${mine}`}
              {...{ code, semester }}
              index={mine}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

const Classes = ({
  title,
  ...rest
}: IndexRef & { title: string; semester: string }) => (
  <div className="space-y-1">
    <p className="font-medium tabular-nums">{title}</p>
    <IndexClasses {...rest} />
  </div>
)

export default IndexPeek
