"use client"

import { lazy, Suspense, useState } from "react"

import { heldWant, holds, type Group } from "@/lib/swap/board-view"
import type { BoardOffer, IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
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

/** Thin lines that stop short of the card's edges: one table, not strips. */
const LINES = "divide-border border-border mx-5 divide-y border-t"

/** Shared by the column headings and the rows, so they line up. */
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 md:gap-x-4 md:grid-cols-[12rem_minmax(0,1fr)_5.5rem_6rem]"

export interface ModuleContext {
  semester: string
  now: number | null
  plan: Record<string, string>
  /** Module code -> the index their live request for it gives. */
  posted: Map<string, string>
  /** "SC2002 10234" of each index their live requests want. */
  requested: Set<string>
  /** Null when posting is not open. */
  onSwap: ((picked: Picked) => void) | null
  /** Opens My swaps at their request for a module. */
  onMine: (code: string) => void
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
    <p className="flex min-w-0 flex-wrap items-baseline gap-1.5 text-sm tabular-nums">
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
  posted,
  requested,
  onSwap,
  onMine
}: {
  offer: BoardOffer
  onSwap: NonNullable<ModuleContext["onSwap"]>
} & Pick<ModuleContext, "plan" | "posted" | "requested" | "onMine">) => {
  const want = { code: offer.code, index: offer.index }
  if (!offer.wants.length) return null
  const yours = posted.get(offer.code) === offer.index
  const asked = yours || requested.has(`${offer.code} ${offer.index}`)
  return (
    <Button
      // One width, so they line up. Theirs or asked for is a status, not a choice.
      variant={asked ? "ghost" : "default"}
      size="sm"
      className={cn("w-24", asked && "text-muted-foreground")}
      aria-label={
        asked
          ? `${yours ? "Your request for" : "Requested"} ${offer.code} ${offer.index}: see My swaps`
          : `Swap for ${offer.code} ${offer.index}`
      }
      onClick={() =>
        asked
          ? onMine(offer.code)
          : onSwap({
              want,
              have: heldWant(offer, plan),
              options: offer.wants.map(([, index]) => index)
            })
      }>
      {yours ? "Yours" : asked ? "Requested" : "Swap"}
    </Button>
  )
}

const OfferRow = ({
  offer,
  semester,
  plan,
  posted,
  requested,
  onSwap,
  onMine
}: Omit<ModuleContext, "now"> & { offer: BoardOffer }) => {
  const has = { code: offer.code, index: offer.index }

  return (
    <li className={cn(COLUMNS, "items-center gap-y-2 py-3")}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-sm">
        <span className="font-semibold tabular-nums">
          <PhoneLabel>They have</PhoneLabel>
          <IndexPeek {...has} semester={semester} mine={plan[offer.code]} />
        </span>
        <IndexVacancy {...has} semester={semester} />
        <span className="text-muted-foreground text-xs md:hidden">
          {students(offer.count)}
        </span>
      </p>
      <div className="min-w-0 max-md:order-1 max-md:col-span-2">
        <Wants offer={offer} plan={plan} semester={semester} />
      </div>
      {/* Beside the indexes, not under one, so both sides share a line. */}
      <p className="text-muted-foreground text-right text-xs max-md:hidden">
        {students(offer.count)}
      </p>
      <div className="flex justify-end">
        {onSwap && (
          <SwapButton {...{ offer, plan, posted, requested, onSwap, onMine }} />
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

  // The board takes a minute to show a new request, and drops a matched one.
  const mine = context.posted.get(group.code)
  if (!group.offers.length)
    return (
      <div className="border-border mx-5 flex flex-wrap items-center justify-between gap-3 border-t py-4 text-sm">
        <p className="text-muted-foreground">
          {mine
            ? `You posted a request for ${group.code} ${mine}. Nobody else has yet.`
            : `Nobody has posted a swap for ${group.code} yet.${context.onSwap ? " Post yours and we match you when someone does." : ""}`}
        </p>
        <div className="flex flex-wrap items-center gap-4">
          {seeAll}
          {mine ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => context.onMine(group.code)}>
              Go to My swaps
            </Button>
          ) : (
            context.onSwap && (
              <Button size="sm" onClick={() => context.onStart(group.code)}>
                New swap request
              </Button>
            )
          )}
        </div>
      </div>
    )

  return (
    <div className={LINES}>
      <div
        aria-hidden
        className={cn(
          COLUMNS,
          "text-muted-foreground py-2 text-xs max-md:hidden"
        )}>
        <span>They have</span>
        <span>They want</span>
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
      <div className="text-muted-foreground flex items-center justify-between gap-4 py-3 text-xs">
        {taken && (
          <p data-taken>
            Last swap: {taken.a.index} for {taken.b.index}
            {context.now !== null &&
              `, ${agoLabel("", taken.at, context.now).trim()}`}
          </p>
        )}
        <span className="ml-auto">{seeAll}</span>
      </div>
    </div>
  )
}

export default BrowseModule
