"use client"

import { useCourseVacancies } from "@/hooks/use-vacancies"
import { cn } from "@/lib/utils"
import type { IndexRef } from "@/lib/swap/types"
import {
  VACANCY_TONE_CLASS,
  vacancyLabel,
  vacancyTone
} from "@/lib/vacancy/format"

/** One index's live vacancies, or nothing when NTU does not list it. */
export const IndexVacancy = ({
  code,
  index,
  semester
}: IndexRef & { semester: string }) => {
  const counts = useCourseVacancies(code, semester)?.indexes[index]
  if (!counts) return null
  return (
    <span className={cn("text-xs", VACANCY_TONE_CLASS[vacancyTone(counts)])}>
      {vacancyLabel(counts)}
    </span>
  )
}
