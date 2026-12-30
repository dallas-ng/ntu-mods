"use client"

import { useMemo } from "react"

import { useAllModules } from "@/hooks/use-all-modules"
import { useCurrentPlan } from "@/hooks/use-current-plan"
import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { useStarsOpensAt } from "@/hooks/use-swap-board"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { parseSem } from "@/lib/semester-terms"
import { ownSessions } from "@/lib/own-sessions"
import { clashesWith } from "@/lib/swap/clashes"
import type { IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { chipBase, controlOnCard } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ClassSlots } from "@/components/mods/class-slots"

import { IndexVacancy } from "./index-vacancy"
import { sgtDay, sgtDayTime } from "./utils"

/** Rows in a card, split by thin lines that stop short of its edges. */
export const CARD_ROWS = "divide-border divide-y *:mx-5"

/**
 * The lesser buttons on a card. In the dark a page-coloured button is a black
 * hole there, so it gets a lighter fill than the card instead.
 */
export const ON_CARD = cn(controlOnCard, "dark:bg-accent dark:hover:bg-input")

/** One width for the short `sm` buttons on cards, less where three do not fit. */
export const BUTTON_WIDTH = "w-22 shrink"

/** Says how a row concerns the student. A label only: the button is beside it. */
export const YoursChip = ({ children }: { children: React.ReactNode }) => (
  <span
    className={cn(
      chipBase,
      "bg-foreground text-background text-xs font-medium whitespace-nowrap"
    )}>
    {children}
  </span>
)

/** A label and its indexes, which wrap beside it and not under it. */
export const IndexChips = ({
  label,
  className,
  labelClassName,
  children
}: {
  label: string
  className?: string
  labelClassName?: string
  children: React.ReactNode
}) => (
  <div className={cn("flex min-w-0 items-baseline gap-2 text-sm", className)}>
    <span className={cn("text-muted-foreground w-18 shrink-0", labelClassName)}>
      {label}
    </span>
    <div className="flex min-w-0 flex-wrap items-baseline gap-1.5 tabular-nums">
      {children}
    </div>
  </div>
)

export const ModuleTitle = ({ code }: { code: string }) => {
  const { modules } = useAllModules()
  const title = useMemo(
    () => modules.find((m) => m.code === code)?.title,
    [modules, code]
  )
  return title ? (
    <span className="text-muted-foreground font-normal">{title}</span>
  ) : null
}

/** The classes that tell an index apart, as on the module page. */
export const IndexClasses = ({
  code,
  index,
  semester,
  unlike
}: IndexRef & {
  semester: string
  /** Leaves out the classes this index has too, so only changes show. */
  unlike?: string
}) => {
  const { year, semester: term } = parseSem(semester)
  const { indexes, isLoading } = useSeasonIndexes(year, term)
  const all = indexes[code]
  const own = useMemo(() => {
    const same = (all && unlike && all[unlike]) || []
    return (ownSessions(all ?? {})[index] ?? []).filter(
      (a) =>
        !same.some(
          (b) => a.type === b.type && a.day === b.day && a.time === b.time
        )
    )
  }, [all, index, unlike])
  if (isLoading)
    return (
      <div className="flex h-6 items-center">
        <Skeleton className="h-5 w-44" />
      </div>
    )
  if (!own.length)
    return (
      <p className="text-muted-foreground">
        {!all?.[index]?.length
          ? "No classes listed"
          : unlike
            ? "Same times as yours"
            : "Same times as every index"}
      </p>
    )
  return (
    <TooltipProvider delayDuration={200}>
      <ClassSlots index={index} own={own} sessions={all[index]} />
    </TooltipProvider>
  )
}

/** Warns when an index they would get clashes with their timetable. */
export const ClashNote = ({
  code,
  index,
  semester
}: IndexRef & { semester: string }) => {
  const { year, semester: term } = parseSem(semester)
  const { indexes } = useSeasonIndexes(year, term)
  const plan = useCurrentPlan()
  const clashes = clashesWith(indexes[code]?.[index] ?? [], plan, indexes, code)
  return clashes.length ? (
    <p className="text-destructive text-xs">
      Clashes with {clashes.join(", ")}
    </p>
  ) : null
}

const slotsOf = (classes: Index[] = []) =>
  [...new Set(classes.map((c) => `${c.type} ${c.day} ${c.time}`))].sort().join()

/**
 * What to know about the index they get: a clash with their timetable, or the
 * same times as the one they give, which would otherwise look like a mistake.
 */
export const GetNotes = ({
  give,
  get: { code, index },
  semester
}: {
  give: string
  get: IndexRef
  semester: string
}) => {
  const { year, semester: term } = parseSem(semester)
  const { indexes } = useSeasonIndexes(year, term)
  const ours = indexes[code]?.[give]
  const same = !!ours && slotsOf(ours) === slotsOf(indexes[code][index])
  return (
    <>
      {same && (
        <p className="text-muted-foreground text-xs">
          Same times as {give}. The group, room or weeks can differ.
        </p>
      )}
      <ClashNote code={code} index={index} semester={semester} />
    </>
  )
}

/**
 * Says when a wanted index can be had without anyone's help, and when we
 * emailed about it, so someone coming back from that email finds it here.
 */
export const FreeNow = ({
  code,
  index,
  semester,
  emailedAt = null
}: IndexRef & { semester: string; emailedAt?: number | null }) => {
  const counts = useCourseVacancies(code, semester)?.indexes[index]
  const starsOpensAt = useStarsOpensAt()
  const free = !!counts && counts[0] > 0
  if (!free && emailedAt === null) return null
  return (
    <>
      {free && (
        <p className="text-success">
          {index} has a vacancy: you can take it{" "}
          {starsOpensAt === null
            ? "now"
            : `when the add/drop period starts on ${sgtDay(starsOpensAt)}`}
          , no swap needed.
        </p>
      )}
      {emailedAt !== null && (
        <p className="text-muted-foreground text-xs">
          We emailed you about a vacancy in {index} on {sgtDayTime(emailedAt)}.{" "}
          {free
            ? "If you get it, cancel this request."
            : counts
              ? "It is full again, so we are still looking for a swap."
              : "If you got it, cancel this request."}
        </p>
      )}
    </>
  )
}

/** One index in a card. Classes drop under the number on phones. */
export const IndexRow = ({
  label,
  code,
  index,
  semester,
  children
}: {
  label: string
  code: string
  index: string
  semester: string
  /** Notes under its classes. */
  children?: React.ReactNode
}) => (
  <div className="grid items-center gap-x-4 gap-y-2 py-3 text-sm md:grid-cols-[13rem_minmax(0,1fr)]">
    <div className="flex min-w-0 items-center gap-2">
      <span className="text-muted-foreground w-20 shrink-0">{label}</span>
      <span className="font-semibold tabular-nums">{index}</span>
      <IndexVacancy code={code} index={index} semester={semester} />
    </div>
    <div className="min-w-0 space-y-1">
      <IndexClasses code={code} index={index} semester={semester} />
      {children}
    </div>
  </div>
)
