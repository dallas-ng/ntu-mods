"use client"

import { Check } from "lucide-react"

import { getIndexType } from "@/lib/get-index-type"
import { getIndexTypeStyle } from "@/lib/get-index-type-style"
import { DAY_MAP } from "@/lib/module-constants"
import { cn } from "@/lib/utils"
import {
  VACANCY_TONE_CLASS,
  vacancyLabel,
  vacancyTone
} from "@/lib/vacancy/format"
import type { VacancyCounts } from "@/lib/vacancy/parse"

import { VacancyDot } from "../mods/class-slot-tooltip"
import VacancyUpdated from "../vacancy-updated"
import InfoTip from "./info-tip"

/** One class of an index. */
export const IndexCommandItem = ({ index }: { index: Index }) => {
  const indexStyle = getIndexTypeStyle(index.type)
  const isOnline = !index.day || index.day === 0

  return (
    <div>
      <div className="flex w-full justify-between gap-2">
        <span>
          {isOnline ? "Online" : (DAY_MAP as Record<number, string>)[index.day]}
        </span>

        <span className={cn(indexStyle.textAlt, "font-semibold")}>
          {getIndexType(index.type)} - {index.group}
        </span>
      </div>

      <div className="text-muted-foreground flex w-full justify-between gap-2 text-xs">
        <span>{isOnline ? "No scheduled timeslot" : index.time}</span>
        <span>{index.venue}</span>
      </div>
    </div>
  )
}

/** Above a list of indexes: the lecture they share, then the column names. */
export const IndexListHeader = ({
  lectures,
  vacanciesAt,
  reserveVacancy,
  columns
}: {
  /** From `commonLectures`: empty when the indexes differ. */
  lectures: Index[]
  /** When the vacancies were read, once they have loaded. */
  vacanciesAt?: number
  /** As passed to the options, so the columns line up. */
  reserveVacancy: boolean
  /** Off when no index is listed. */
  columns: boolean
}) => (
  <>
    {lectures.length > 0 && (
      <div className="w-full shrink-0 space-y-1 border-b px-3 py-1.5 text-sm">
        {/* The vacancy age shares this line rather than a row of its own. */}
        <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
          <p className="flex items-center whitespace-nowrap">
            Common lecture
            <InfoTip>
              A lecture every index of this module shares. It stays the same
              whichever index you pick.
            </InfoTip>
          </p>
          {vacanciesAt !== undefined && (
            <VacancyUpdated at={vacanciesAt} className="whitespace-nowrap" />
          )}
        </div>

        {lectures.map((index, idx) => (
          <IndexCommandItem key={idx} index={index} />
        ))}
      </div>
    )}

    {vacanciesAt !== undefined && lectures.length === 0 && (
      <div className="flex w-full shrink-0 justify-end border-b px-3 py-1">
        <VacancyUpdated at={vacanciesAt} />
      </div>
    )}

    {columns && (
      <div className="bg-background sticky top-0 z-20 flex w-full items-center gap-2 border-b p-1 text-xs">
        <div className="flex gap-1">
          <span className="w-4" />
          <span
            className={cn(
              "text-center",
              reserveVacancy ? "w-16 text-left" : "w-[43px]"
            )}>
            Code
          </span>
        </div>

        <span className="w-full">Day / Time</span>
        <span className="text-end whitespace-nowrap">Group / Venue</span>
      </div>
    )}
  </>
)

/** An index as listed in a picker: number, vacancies and classes. */
export const IndexOption = ({
  indexKey,
  slots,
  active,
  counts,
  reserveVacancy,
  hasCommonLecture,
  note
}: {
  indexKey: string
  slots: Index[]
  active: boolean
  counts?: VacancyCounts
  /** Every row keeps room for vacancies, loaded or not. */
  reserveVacancy: boolean
  /** Lectures are listed once above the list instead. */
  hasCommonLecture?: boolean
  /** Extra line under the classes, for swap hints. */
  note?: React.ReactNode
}) => (
  <div className="flex w-full justify-between gap-2 text-sm">
    <span className="flex items-start gap-1">
      <Check
        className={cn(
          "mt-0.5 inline size-4 shrink-0",
          active ? "opacity-100" : "opacity-0"
        )}
      />

      {/* Fixed width while vacancies show, so "5 waiting"
          does not push one row's times out of line. */}
      <span className={cn("flex flex-col", reserveVacancy && "w-16 shrink-0")}>
        <span className="font-semibold tabular-nums">{indexKey}</span>
        {/* The grid's dot, so the colour reads at a glance. */}
        {counts && (
          <span
            className={cn(
              "flex items-center gap-1 text-xs font-medium whitespace-nowrap tabular-nums",
              VACANCY_TONE_CLASS[vacancyTone(counts)]
            )}>
            <VacancyDot counts={counts} />
            {vacancyLabel(counts)}
          </span>
        )}
        {counts && counts[1] > 0 && (
          <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
            {counts[1]} waiting
          </span>
        )}
      </span>
    </span>

    {/* Dont remove this flex-col, there can be multiple timeslots for 1 index (e.g. lab, tutorial, lecture) */}
    <div className="flex w-full flex-col gap-1">
      {slots.map((index, i) => {
        if (hasCommonLecture && getIndexType(index.type) === "LEC") return null

        return <IndexCommandItem key={i} index={index} />
      })}
      {note && <div className="text-xs">{note}</div>}
    </div>
  </div>
)
