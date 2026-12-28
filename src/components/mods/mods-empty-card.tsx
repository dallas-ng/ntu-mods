"use client"

import type { AllModule } from "@/types/mods"
import { formatSemesterSlash } from "@/lib/semesters"
import { cn } from "@/lib/utils"
import { cardVariants } from "@/components/ui/card"

import { Button } from "../ui/button"
import { semesterStatus } from "@/lib/semester-terms"

/** "was last offered in AY2024/25 Semester 1", for a module not running now. */
const offeringText = ({ latestYear, latestSemester }: AllModule) => {
  const verb =
    semesterStatus(latestYear, latestSemester) === "past"
      ? "was last offered"
      : "is next offered"
  return `${verb} in ${formatSemesterSlash(latestYear, latestSemester)}`
}

const ModsEmptyCard = ({
  searchTerm,
  currentSemesterLabel,
  notRunning,
  onShowAllSemesters,
  onReset,
  compact = false
}: {
  searchTerm?: string
  /** E.g. "Semester 2", for "Not offered in Semester 2." */
  currentSemesterLabel?: string
  /** First match for the same search across every semester. */
  notRunning?: AllModule
  onShowAllSemesters?: () => void
  onReset: () => void
  /** No illustration and less padding, for an inline list. */
  compact?: boolean
}) => {
  const offered = currentSemesterLabel ? notRunning : undefined

  return (
    <div
      className={cn(
        cardVariants(),
        "w-full text-center",
        compact ? "space-y-3 p-4" : "space-y-4 p-8"
      )}>
      {!compact && (
        <div className="flex justify-center">
          <img
            src="/not-found.svg"
            alt=""
            width={300}
            height={200}
            className="pb-4"
          />
        </div>
      )}

      <div>
        {offered ? (
          <p className="text-sm">
            Not offered in {currentSemesterLabel}.{" "}
            <span className="font-medium">
              {offered.code} {offered.title}
            </span>{" "}
            {offeringText(offered)}.
          </p>
        ) : (
          <p className="text-sm">
            {searchTerm
              ? `No modules match "${searchTerm}"`
              : "No modules match your filters"}
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        {offered && onShowAllSemesters && (
          <Button onClick={onShowAllSemesters}>
            Show modules from all semesters
          </Button>
        )}
        <Button variant="secondary" onClick={onReset}>
          Reset filters
        </Button>
      </div>
    </div>
  )
}

export default ModsEmptyCard
