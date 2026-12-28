/**
 * Pure data, no `import.meta.env` — unlike constants.ts, this file is safe to
 * import from plain Node/tsx scripts that aren't run through Vite, e.g.
 * server/db/json-source.ts and the build scripts that use it. Importing
 * constants.ts directly from one of those crashes on `import.meta.env.DEV`
 * being undefined outside a Vite context.
 */

export const STARS_TIMESLOTS = [
  { start: 800, end: 830 },
  { start: 830, end: 900 },
  { start: 900, end: 930 },
  { start: 930, end: 1000 },
  { start: 1000, end: 1030 },
  { start: 1030, end: 1100 },
  { start: 1100, end: 1130 },
  { start: 1130, end: 1200 },
  { start: 1200, end: 1230 },
  { start: 1230, end: 1300 },
  { start: 1300, end: 1330 },
  { start: 1330, end: 1400 },
  { start: 1400, end: 1430 },
  { start: 1430, end: 1500 },
  { start: 1500, end: 1530 },
  { start: 1530, end: 1600 },
  { start: 1600, end: 1630 },
  { start: 1630, end: 1700 },
  { start: 1700, end: 1730 },
  { start: 1730, end: 1800 },
  { start: 1800, end: 1830 },
  { start: 1830, end: 1900 },
  { start: 1900, end: 1930 },
  { start: 1930, end: 2000 },
  { start: 2000, end: 2030 },
  { start: 2030, end: 2100 },
  { start: 2100, end: 2130 },
  { start: 2130, end: 2200 },
  { start: 2200, end: 2230 },
  { start: 2230, end: 2300 },
  { start: 2300, end: 2330 },
  { start: 2330, end: 2359 }
] as const

/** NTU's class types and their names, in the order the site lists them. */
export const COURSE_TYPE = {
  LEC: "Lecture",
  TUT: "Tutorial",
  LAB: "Lab",
  SEM: "Seminar",
  DES: "Design",
  PRJ: "Project"
} as const

export const INDEX_TYPES = Object.keys(COURSE_TYPE) as IndexType[]

export const MODULE_CATEGORY = {
  CORE: "Core",
  GLOAD: "BDE",
  MLOAD: "Minors",
  GERP: "General Education",
  CNY: "C N Yang Scholars",
  USP: "C N Yang Scholars"
} as const

export const MODULE_TYPES = Object.keys(MODULE_CATEGORY) as ModuleType[]

export const MODULE_FACULTY = {
  ACC: "Accountancy",
  ADM: "Art, Design & Media",
  BMS: "Biomedical Sciences",
  BS: "Biological Sciences",
  BUS: "Business",
  CBE: "Chemical & Biomolecular Engineering",
  CE: "Computer Engineering",
  CEE: "Civil & Environmental Engineering",
  CHEM: "Chemistry and Biological Chemistry",
  CHIN: "Chinese",
  CS: "Communication Studies",
  CSC: "Computer Science",
  ECON: "Economics",
  EEE: "Electrical & Electronic Engineering",
  EESS: "Environmental Earth Systems Science",
  ELH: "English",
  HIST: "History",
  ICC: "Interdisciplinary Collaborative Courses",
  LMS: "Linguistics & Multilingual Studies",
  MAT: "Materials Engineering",
  MATH: "Mathematical Sciences",
  ME: "Mechanical Engineering",
  MED: "Medicine",
  MS: "Maritime Studies",
  NIE: "NIE",
  NTC: "Nanyang Technopreneurship Centre",
  PHIL: "Philosophy",
  PHY: "Physics and Applied Physics",
  PPGA: "Public Policy & Global Affairs",
  PSY: "Psychology",
  SOC: "Sociology",
  SOH: "Humanities",
  SPS: "Physical and Mathematical Sciences",
  SSM: "Sport Science & Management",
  SSS: "Social Sciences",
  OTHERS: "Others"
} as const

/**
 * A school's name in running text and article tables, where the short name the
 * filters use is not enough.
 */
export const schoolName = (school: ModuleFaculty | "") =>
  school === "ME"
    ? "Mechanical & Aerospace Engineering"
    : school === "NIE"
      ? "National Institute of Education"
      : school
        ? MODULE_FACULTY[school]
        : "Other"

/**
 * School labels for exam module prefixes. Shared prefixes reuse MODULE_FACULTY
 * so /mods and /exams never call the same school two different names; legacy
 * exam-only prefixes map to the same labels as their current prefix.
 */
export const EXAM_FACULTY_LABELS: Record<string, string> = {
  ...MODULE_FACULTY,
  BG: MODULE_FACULTY.BS,
  CV: MODULE_FACULTY.CEE,
  EE: MODULE_FACULTY.EEE,
  ES: "Earth Sciences",
  MA: "Mechanical & Aerospace Engineering",
  MH: MODULE_FACULTY.MATH,
  MT: MODULE_FACULTY.MS,
  PH: MODULE_FACULTY.PHY,
  RE: "Real Estate"
}
