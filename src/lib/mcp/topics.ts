import type { McpToolName } from "@/lib/mcp/tools"

// What the server covers, one phrase per tool, for every sentence that lists it.
// Keyed by tool, so a new tool fails tsc until it is described here; null means
// another tool's phrase already covers it.
const TOPIC_BY_TOOL = {
  list_semesters: null,
  search_modules: "module records",
  get_module: null,
  get_module_indexes: "class indexes",
  get_vacancies: "index vacancies",
  get_exam: "exam timetables",
  list_exams: null,
  get_programme_au: "programme AU requirements",
  check_degree_progress: "degree progress",
  plan_timetable: "timetable planning",
  get_academic_calendar: "the academic calendar",
  calculate_cgpa_targets: "CGPA planning",
  project_cgpa: null,
  get_fgo_rules: "FGO (S/U) choices",
  optimise_fgo: null
} as const satisfies Record<McpToolName, string | null>

/** "module records, class indexes, ... and programme AU requirements" */
export const MCP_TOPICS = new Intl.ListFormat("en-GB").format(
  Object.values(TOPIC_BY_TOOL).flatMap((topic) => topic ?? [])
)

/**
 * Trigger-oriented description for MCP discovery surfaces (serverInfo,
 * server-card, AI catalog). Written so agents recognise NTU student queries by
 * the keywords students actually use.
 */
export const MCP_SERVER_DESCRIPTION =
  "Use for Nanyang Technological University (NTU) Singapore student queries: looking up module codes, prerequisites, AU and syllabi; finding BDEs (Broadening and Deepening Electives), no-exam or pass/fail electives; checking class indexes, venues, STARS vacancies and waitlists; checking exam dates and clashes; building clash-free timetables; checking the NTU academic calendar and teaching week; comparing degree programme AU requirements (Core, MPE, ICC, BDE) and Degree Audit progress; planning CGPA and honours classes; and FGO (S/U) rules and optimisation. Read-only, no sign-in required."

/**
 * Sent in MCP `initialize` so clients know when to reach for NTUMods tools and
 * how to route common NTU student intents.
 */
export const MCP_SERVER_INSTRUCTIONS = [
  MCP_SERVER_DESCRIPTION,
  "Not for STARS registration, official results, or other universities (such as NUS or SMU).",
  "Routing:",
  "- BDEs, electives, no-exam, no-prerequisite or pass/fail courses: call search_modules (use category='BDE' for Broadening and Deepening Electives, and combine noExam, noPrerequisites, passFail, school, level, au or topic).",
  "- Specific module code (e.g. SC1003, MH1810, CC0001): call get_module for full details, get_module_indexes for class times/venues, get_vacancies for STARS vacancies/waitlists, and get_exam for exam date/time.",
  "- Clash-free timetables or picking STARS indexes: call plan_timetable and share the NTUMods link it returns.",
  "- Degree AU requirements, minors or Degree Audit progress: call get_programme_au (once per degree to compare) or check_degree_progress.",
  "- CGPA, honours targets or FGO (S/U): call calculate_cgpa_targets, project_cgpa, or get_fgo_rules before giving FGO/S/U advice and optimise_fgo to pick modules. Never send student names, matriculation numbers, module codes or transcripts to grade or progress tools."
].join("\n")
