import type { CourseFile, CourseOffering } from "@/types/data"
import { currentSemester, currentYear } from "@/lib/semesters"

/** One semester of a course, by default the current one. */
export const testOffering = ({
  course,
  ...over
}: Partial<Omit<CourseOffering, "course">> & {
  course?: Partial<CourseOffering["course"]>
} = {}): CourseOffering => ({
  year: currentYear,
  semester: currentSemester,
  course: {
    code: "SC1003",
    title: "Intro to CS",
    au: "3.0",
    searchKeys: [],
    ...course
  },
  faculty: "",
  categories: [],
  indexes: {},
  ...over
})

/** A course's file, as the build writes it. */
export const testCourse = (
  offerings: CourseOffering[] = [testOffering()],
  over: Partial<Omit<CourseFile, "offerings">> = {}
): CourseFile => ({
  offerings,
  requires: [],
  requiredBy: [],
  titles: {},
  related: [],
  ...over
})
