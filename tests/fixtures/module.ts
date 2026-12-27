import type { AllModule } from "@/types/mods"
import { currentSemester, currentYear } from "@/lib/semesters"

/** A module offered in the current semester, as a row of modules.json. */
export const testModule = (overrides: Partial<AllModule> = {}): AllModule => ({
  code: "CZ2001",
  title: "Algorithms",
  au: "3",
  faculty: "CSC",
  categories: ["CORE"],
  latestYear: currentYear,
  latestSemester: currentSemester,
  isCurrentSemester: true,
  ...overrides
})

/**
 * Semesters that stay past and upcoming whatever the current one is, so a data
 * update never fails a test.
 */
export const PAST = { year: "2019", semester: "2" }
export const UPCOMING = { year: "2099", semester: "S" }
