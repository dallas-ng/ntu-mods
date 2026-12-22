"use client"

import { useState } from "react"

import { heldWant, holds, type Group } from "@/lib/swap/board-view"
import type { BoardOffer, IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { controlOnCard } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import ShowMore from "@/components/mods/show-more"

import { CARD_ROWS, IndexClasses } from "./index-row"
import { IndexVacancy } from "./index-vacancy"
import { agoLabel, students } from "./utils"

const OFFERS_SHOWN = 5
const OFFERS_MORE = 10
const WANTS_SHOWN = 4

/** Shared by the column headings and the rows, so they line up. */
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-5 md:grid-cols-[10rem_minmax(0,1fr)_minmax(0,15rem)_4rem]"

export interface ModuleContext {
  semester: string
  now: number | null
  plan: Record<string, string>
  /** Null when posting is not open. */
  onHave: ((have: IndexRef, want: IndexRef) => void) | null
}

/** Stands in for the column heading on phones. */
const PhoneLabel = ({ children }: { children: string }) => (
  <span className="text-muted-foreground text-sm font-normal md:hidden">
    {children}{" "}
  </span>
)

const Wants = ({
  offer,
  plan
}: {
  offer: BoardOffer
  plan: Record<string, string>
}) => {
  const [all, setAll] = useState(false)
  // Held first, so the one that matters is never behind "more".
  const held = ([code, index]: BoardOffer["wants"][number]) =>
    holds(plan, { code, index })
  const wants = [...offer.wants].sort(
    (a, b) => Number(held(b)) - Number(held(a))
  )
  const hidden = all ? 0 : Math.max(0, wants.length - WANTS_SHOWN)

  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-sm tabular-nums">
      <PhoneLabel>They want</PhoneLabel>
      {wants.slice(0, wants.length - hidden).map((want) => (
        <span
          key={want[1]}
          className={held(want) ? "text-primary font-medium" : undefined}>
          {held(want) ? `Your ${want[1]}` : want[1]}
        </span>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          className={cn(textLinkVariants({ variant: "action" }), "text-xs")}
          onClick={() => setAll(true)}>
          +{hidden} more
        </button>
      )}
    </p>
  )
}

const SwapButton = ({
  offer,
  plan,
  onHave
}: {
  offer: BoardOffer
  plan: Record<string, string>
  onHave: NonNullable<ModuleContext["onHave"]>
}) => {
  const want = { code: offer.code, index: offer.index }
  const mine = heldWant(offer, plan)
  const [first] = offer.wants

  if (!first) return null
  const label = `Swap for ${offer.code} ${offer.index}`
  // The index they hold, or the only one wanted, needs no picking.
  const have =
    mine ??
    (offer.wants.length === 1 ? { code: first[0], index: first[1] } : null)
  if (have)
    return (
      <Button
        variant="outline"
        size="sm"
        className={controlOnCard}
        aria-label={label}
        onClick={() => onHave(have, want)}>
        Swap
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={controlOnCard}
          aria-label={label}>
          Swap
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Which index do you have?</DropdownMenuLabel>
        {offer.wants.map(([code, index]) => (
          <DropdownMenuItem
            key={index}
            onSelect={() => onHave({ code, index }, want)}>
            {index}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const OfferRow = ({
  offer,
  semester,
  now,
  plan,
  onHave
}: ModuleContext & { offer: BoardOffer }) => {
  const has = { code: offer.code, index: offer.index }

  return (
    <li className={cn(COLUMNS, "items-center gap-y-2 py-3")}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold tabular-nums">
            <PhoneLabel>They have</PhoneLabel>
            {offer.index}
          </span>
          <IndexVacancy {...has} semester={semester} />
        </p>
        <p className="text-muted-foreground text-xs">
          {students(offer.count)}
          {now !== null && ` · ${agoLabel("", offer.updatedAt, now).trim()}`}
        </p>
      </div>
      <div className="min-w-0 max-md:order-1 max-md:col-span-2">
        <IndexClasses {...has} semester={semester} />
      </div>
      <div className="min-w-0 max-md:order-2 max-md:col-span-2">
        <Wants offer={offer} plan={plan} />
      </div>
      <div className="flex justify-end">
        {onHave && <SwapButton offer={offer} plan={plan} onHave={onHave} />}
      </div>
    </li>
  )
}

/** One module's offers and its last swap, mounted while its row is open. */
const BrowseModule = ({
  group,
  ...context
}: ModuleContext & { group: Group }) => {
  const [limit, setLimit] = useState(OFFERS_SHOWN)
  // No button for the sake of one or two rows.
  const shown = group.offers.length <= limit + 2 ? undefined : limit
  const offers = group.offers.slice(0, shown)
  const taken = group.taken[0]

  return (
    <div className={cn(CARD_ROWS, "border-background border-t-2")}>
      <div
        aria-hidden
        className={cn(
          COLUMNS,
          "text-muted-foreground py-2 text-xs max-md:hidden"
        )}>
        <span>They have</span>
        <span>Classes</span>
        <span>They want</span>
      </div>
      <ul className={CARD_ROWS}>
        {offers.map((offer) => (
          <OfferRow key={offer.index} offer={offer} {...context} />
        ))}
      </ul>
      {group.offers.length > offers.length && (
        <ShowMore
          shown={offers.length}
          total={group.offers.length}
          onClick={() => setLimit((n) => n + OFFERS_MORE)}
          className="px-5 py-4"
        />
      )}
      <div className="text-muted-foreground flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3 text-xs">
        {taken && (
          <span data-taken>
            Last swap: {taken.a.index} with {taken.b.index}
            {context.now !== null &&
              `, ${agoLabel("", taken.at, context.now).trim()}`}
          </span>
        )}
        <TextLink href={`/mods/${group.code}`} variant="muted">
          All {group.code} indexes
        </TextLink>
      </div>
    </div>
  )
}

export default BrowseModule
