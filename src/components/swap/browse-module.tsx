"use client"

import { useState } from "react"

import { replaceSearchParams } from "@/hooks/use-search-params"
import { heldWant, holds, type Group } from "@/lib/swap/board-view"
import { SWAP_PATH } from "@/lib/swap/config"
import type { BoardOffer, IndexRef, MyWatch, SwapBoard } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { controlOnCard } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import ShowMore from "@/components/mods/show-more"

import { WatchSwitch } from "./form-parts"
import { CARD_ROWS, IndexClasses } from "./index-row"
import { IndexVacancy } from "./index-vacancy"
import { agoLabel, swapHref } from "./utils"

const OFFERS_SHOWN = 5
const OFFERS_MORE = 10
const WANTS_SHOWN = 4
const TAKEN_SHOWN = 1

export interface ModuleContext {
  semester: string
  stats: SwapBoard["stats"]
  now: number | null
  plan: Record<string, string>
  /** Null until signed in and onboarded. */
  watches: MyWatch[] | null
  /** Null when posting is not open. */
  onHave: ((have: IndexRef, want: IndexRef) => void) | null
}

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
    <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs tabular-nums">
      <span className="text-muted-foreground mr-0.5">Wants</span>
      {wants.slice(0, wants.length - hidden).map((want) => (
        <span
          key={want[1]}
          className={cn(
            "rounded-md px-1.5 py-0.5",
            held(want) ? "bg-primary-subtle text-primary" : "bg-background"
          )}>
          {want[1]}
          {want[2] > 1 && (
            <>
              {" "}
              <span className="sr-only">wanted by</span>
              <span aria-hidden>×</span>
              {want[2]}
            </>
          )}
        </span>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          className={textLinkVariants({ variant: "action" })}
          onClick={() => setAll(true)}>
          +{hidden} more
        </button>
      )}
    </p>
  )
}

const HaveButton = ({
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
        onClick={() => onHave(have, want)}>
        Swap
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={controlOnCard}>
          Swap
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {offer.wants.map(([code, index]) => (
          <DropdownMenuItem
            key={`${code}:${index}`}
            onSelect={() => onHave({ code, index }, want)}>
            I have {index}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const OfferRow = ({
  offer,
  semester,
  stats,
  now,
  plan,
  watches,
  onHave
}: ModuleContext & { offer: BoardOffer }) => {
  const want = { code: offer.code, index: offer.index }
  const takenAt = stats[offer.code]?.[offer.index]?.[4] ?? null

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-3 md:grid-cols-[10rem_minmax(0,1fr)_minmax(0,13rem)_auto]">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold tabular-nums">{offer.index}</span>
          <IndexVacancy {...want} semester={semester} />
        </p>
        <p className="text-muted-foreground text-xs">
          {offer.count} offering
          {now !== null && ` · ${agoLabel("", offer.updatedAt, now).trim()}`}
        </p>
        {now !== null && takenAt !== null && (
          <p className="text-muted-foreground text-xs">
            {agoLabel("Last taken", takenAt, now)}
          </p>
        )}
      </div>
      <div className="min-w-0 max-md:order-1 max-md:col-span-2">
        <IndexClasses {...want} semester={semester} />
      </div>
      <div className="min-w-0 max-md:order-2 max-md:col-span-2">
        <Wants offer={offer} plan={plan} />
      </div>
      <div className="flex items-center justify-end gap-4">
        <WatchSwitch
          target={want}
          watches={watches}
          onSignIn={() =>
            replaceSearchParams(SWAP_PATH, swapHref({ want }).split("?")[1])
          }
        />
        {onHave && <HaveButton offer={offer} plan={plan} onHave={onHave} />}
      </div>
    </li>
  )
}

/** One module's offers and recent swaps, mounted while its row is open. */
const BrowseModule = ({
  group,
  ...context
}: ModuleContext & { group: Group }) => {
  const [limit, setLimit] = useState(OFFERS_SHOWN)
  // No button for the sake of one or two rows.
  const shown = group.offers.length <= limit + 2 ? undefined : limit
  const offers = group.offers.slice(0, shown)

  return (
    <>
      <ul className={cn(CARD_ROWS, "border-background border-t-2")}>
        {offers.map((offer) => (
          <OfferRow key={offer.index} offer={offer} {...context} />
        ))}
        <li className="text-muted-foreground flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3 text-xs">
          <span className="flex flex-col gap-1">
            {group.taken.slice(0, TAKEN_SHOWN).map((taken) => (
              <span
                key={`${taken.at}:${taken.a.index}:${taken.b.index}`}
                data-taken>
                {taken.a.index} swapped with {taken.b.index}
                {context.now !== null &&
                  `, ${agoLabel("", taken.at, context.now).trim()}`}
              </span>
            ))}
          </span>
          <TextLink href={`/mods/${group.code}`} variant="muted">
            All {group.code} indexes
          </TextLink>
        </li>
      </ul>
      {group.offers.length > offers.length && (
        <ShowMore
          shown={offers.length}
          total={group.offers.length}
          onClick={() => setLimit((n) => n + OFFERS_MORE)}
          className="px-5 pb-4"
        />
      )}
    </>
  )
}

export default BrowseModule
