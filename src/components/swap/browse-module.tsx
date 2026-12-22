"use client"

import { lazy, Suspense, useState } from "react"

import { heldWant, holds, type Group } from "@/lib/swap/board-view"
import type { BoardOffer, IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { controlOnCard } from "@/components/ui/card"
import { textLinkVariants } from "@/components/ui/text-link"
import ShowMore from "@/components/mods/show-more"

import IndexPeek from "./index-peek"
import { IndexVacancy } from "./index-vacancy"
import type { Picked } from "./swap-dialog"
import { agoLabel, students } from "./utils"

const IndexesDialog = lazy(() => import("./indexes-dialog"))

const OFFERS_SHOWN = 5
const OFFERS_MORE = 10
const WANTS_SHOWN = 8

/** On dark, only an outline: a row of near-black boxes is all you would see. */
const ON_CARD = cn(controlOnCard, "dark:hover:bg-accent dark:bg-transparent")

/** Thin lines that stop short of the card's edges: one table, not strips. */
const LINES = "divide-border border-border mx-5 divide-y border-t"

/** Shared by the column headings and the rows, so they line up. */
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 md:grid-cols-[13rem_minmax(0,1fr)_11rem_6rem]"

export interface ModuleContext {
  semester: string
  now: number | null
  plan: Record<string, string>
  /** "SC2002 10234" of each index their live requests want. */
  requested: Set<string>
  /** Null when posting is not open. */
  onSwap: ((picked: Picked) => void) | null
  onMine: () => void
  /** Opens the full form for a module. */
  onStart: (code: string) => void
  /** Opens it with an index they want, and the one they hold if known. */
  onWant: (want: IndexRef) => void
}

/** Stands in for the column heading on phones. */
const PhoneLabel = ({ children }: { children: string }) => (
  <span className="text-muted-foreground text-sm font-normal md:hidden">
    {children}{" "}
  </span>
)

const Wants = ({
  offer,
  plan,
  semester
}: {
  offer: BoardOffer
} & Pick<ModuleContext, "plan" | "semester">) => {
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
        <IndexPeek
          key={want[1]}
          code={want[0]}
          index={want[1]}
          semester={semester}
          mine={plan[offer.code]}
          className={held(want) ? "text-primary font-medium" : undefined}>
          {held(want) ? `Your ${want[1]}` : want[1]}
        </IndexPeek>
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
  requested,
  onSwap,
  onMine
}: {
  offer: BoardOffer
  onSwap: NonNullable<ModuleContext["onSwap"]>
} & Pick<ModuleContext, "plan" | "requested" | "onMine">) => {
  const want = { code: offer.code, index: offer.index }
  if (!offer.wants.length) return null
  const asked = requested.has(`${offer.code} ${offer.index}`)
  return (
    <Button
      // One width, so they line up. Asked for already is a status, not a choice.
      variant={asked ? "ghost" : "outline"}
      size="sm"
      className={cn("w-24", asked ? "text-muted-foreground" : ON_CARD)}
      aria-label={
        asked
          ? `Requested ${offer.code} ${offer.index}: see My swaps`
          : `Swap for ${offer.code} ${offer.index}`
      }
      onClick={() =>
        asked
          ? onMine()
          : onSwap({
              want,
              have: heldWant(offer, plan),
              options: offer.wants.map(([, index]) => index)
            })
      }>
      {asked ? "Requested" : "Swap"}
    </Button>
  )
}

const OfferRow = ({
  offer,
  semester,
  now,
  plan,
  requested,
  onSwap,
  onMine
}: ModuleContext & { offer: BoardOffer }) => {
  const has = { code: offer.code, index: offer.index }

  return (
    <li className={cn(COLUMNS, "items-center gap-y-2 py-3")}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-semibold tabular-nums">
          <PhoneLabel>They have</PhoneLabel>
          <IndexPeek {...has} semester={semester} mine={plan[offer.code]} />
        </span>
        <IndexVacancy {...has} semester={semester} />
      </p>
      <div className="min-w-0 max-md:order-2 max-md:col-span-2">
        <Wants offer={offer} plan={plan} semester={semester} />
      </div>
      {/* Beside the indexes, not under one, so both sides share a line. */}
      <p className="text-muted-foreground text-xs max-md:order-1 max-md:col-span-2 max-md:-mt-2 md:text-right">
        {students(offer.count)}
        {now !== null && ` · ${agoLabel("posted", offer.updatedAt, now)}`}
      </p>
      <div className="flex justify-end">
        {onSwap && (
          <SwapButton {...{ offer, plan, requested, onSwap, onMine }} />
        )}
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

  const [listing, setListing] = useState(false)
  const seeAll = (
    <>
      <button
        type="button"
        className={cn(textLinkVariants({ variant: "muted" }), "shrink-0")}
        onClick={() => setListing(true)}>
        See all indexes
      </button>
      {listing && (
        <Suspense fallback={null}>
          <IndexesDialog
            swaps={{
              code: group.code,
              semester: context.semester,
              mine: context.plan[group.code],
              requested: context.requested,
              onSwap:
                context.onSwap &&
                ((index) => {
                  setListing(false)
                  context.onWant({ code: group.code, index })
                })
            }}
            onClose={() => setListing(false)}
          />
        </Suspense>
      )}
    </>
  )

  if (!group.offers.length)
    return (
      <div className="border-border mx-5 flex flex-wrap items-center justify-between gap-3 border-t py-4 text-sm">
        <p className="text-muted-foreground">
          Nobody has posted a swap for {group.code} yet.
          {context.onSwap && " Post yours and we match you when someone does."}
        </p>
        <div className="flex flex-wrap items-center gap-4">
          {seeAll}
          {context.onSwap && (
            <Button
              variant="outline"
              size="sm"
              className={ON_CARD}
              onClick={() => context.onStart(group.code)}>
              New swap request
            </Button>
          )}
        </div>
      </div>
    )

  return (
    <div className={LINES}>
      <div
        className={cn(
          COLUMNS,
          "text-muted-foreground items-center py-2 text-xs md:grid-cols-[13rem_minmax(0,1fr)_auto]"
        )}>
        <span aria-hidden className="max-md:hidden">
          They have
        </span>
        <span aria-hidden className="max-md:hidden">
          They want
        </span>
        <div className="flex items-center justify-between gap-4 max-md:col-span-2 md:justify-self-end">
          <span>
            <span className="pointer-coarse:hidden">Hover over</span>
            <span className="pointer-fine:hidden">Tap</span> an index to see its
            classes
          </span>
          {seeAll}
        </div>
      </div>
      <ul className="divide-border divide-y">
        {offers.map((offer) => (
          <OfferRow key={offer.index} offer={offer} {...context} />
        ))}
      </ul>
      {group.offers.length > offers.length && (
        <ShowMore
          shown={offers.length}
          total={group.offers.length}
          onClick={() => setLimit((n) => n + OFFERS_MORE)}
          className="py-4"
        />
      )}
      {taken && (
        <p data-taken className="text-muted-foreground py-3 text-xs">
          Last swap: {taken.a.index} for {taken.b.index}
          {context.now !== null &&
            `, ${agoLabel("", taken.at, context.now).trim()}`}
        </p>
      )}
    </div>
  )
}

export default BrowseModule
