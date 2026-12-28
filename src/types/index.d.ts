type Timetable = {
  [moduleKey: string]: string
}

type TimetableWithIndex = {
  [moduleKey: string]: Index[]
}

type Indexes = {
  [indexKey: string]: Index[]
}

type ModuleType = keyof typeof import("@/lib/module-constants").MODULE_CATEGORY

type ModuleFaculty =
  keyof typeof import("@/lib/module-constants").MODULE_FACULTY

interface Index {
  key: string
  type: IndexType // older semesters also have "LEC/STUDIO" and "": read with getIndexType
  group: string // e.g. tutorial group
  day: number // 1 is Monday, 0 is no set day; null in older semesters
  time: string // 0830 - 0930
  venue: string
  remarks: string // pre-reqs, etc
  duration: number // for row span, each unit is 30 minutes
  isCustom?: boolean // slot comes from a user-defined custom block
}

type IndexType = keyof typeof import("@/lib/module-constants").COURSE_TYPE

interface CustomCourseSession {
  type: string // preset (LEC/TUT/LAB/SEM/DES/PRJ) or user-defined label
  day: number // 1-7
  startTime: number // e.g. 830
  endTime: number // e.g. 1030
  venue: string
}

/**
 * One alternative arrangement of a custom block, mirroring a module index: the
 * generator is free to pick whichever variant scores best.
 */
interface CustomCourseIndex {
  id: string
  label: string // e.g. "Option A"
  sessions: CustomCourseSession[]
}

interface CustomCourse {
  id: string
  name: string
  indexes: CustomCourseIndex[]
  selectedIndexId: string
}

interface Exam {
  date: string
  day: number
  start_time: string
  end_time: string
  key: string
  name: string
  duration: number
}

type TimetableCreationMode = "default" | "generation" | "ai"

interface LunchBreak {
  day: number
  startTime: number
  endTime: number
}

interface BlacklistedTimeslot {
  day: number
  startTime: number
  endTime: number
}

interface GenerationConfig {
  dayStartTime: number
  dayEndTime: number
  maxConsecutiveSlots: number
  minGapBetweenClasses: number
  lunchBreaks: LunchBreak[]
  loadPreference: "compact" | "spread"
  skippableTypes: IndexType[]
  blacklistedTimeslots: BlacklistedTimeslot[]
  preferredFreeDays: number[]
  maxDailyHours: number
  preferredDayOrder: "front-load" | "back-load" | "none"
  avoidBackToBackTypes: [IndexType, IndexType][]
  collisionIgnoreTypes: Record<string, IndexType[]>
  /** Drop indexes NTU's vacancy page shows as full. Undefined means false. */
  skipFullIndexes?: boolean
}

interface GeneratedCombination {
  /**
   * Module code -> index key. Custom blocks appear here too, keyed by
   * `__CC__<courseId>` mapped to the chosen CustomCourseIndex id.
   */
  timetable: Timetable
  score: number
  freeDays: number
  daysWithClass: number
  timeslotSignature: string
}

interface ChatMessage {
  id: string
  role: "assistant" | "user"
  content: string
}

declare module "*.wasm" {
  const module: WebAssembly.Module
  export default module
}
