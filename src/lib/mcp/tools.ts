// The tools /mcp serves and /developers/mcp documents. They are WebMCP tools picked
// by name, so descriptions and input schemas have one source
// (webmcp/definitions.ts) and the three surfaces cannot drift. Everything left
// out reads or changes the user's browser state, which the server never has. The
// grade tools take numbers only, never a transcript, name or module code.

import { WEBMCP_TOOLS, type WebMcpToolName } from "@/lib/webmcp/definitions"

export const MCP_TOOL_NAMES = [
  "list_semesters",
  "search_modules",
  "get_module",
  "get_module_indexes",
  "get_vacancies",
  "get_exam",
  "list_exams",
  "get_programme_au",
  "check_degree_progress",
  "plan_timetable",
  "get_academic_calendar",
  "calculate_cgpa_targets",
  "project_cgpa",
  "get_fgo_rules",
  "optimise_fgo"
] as const satisfies readonly WebMcpToolName[]

export type McpToolName = (typeof MCP_TOOL_NAMES)[number]

export type McpToolCategory =
  "catalog" | "exams" | "calendar" | "degree" | "timetable" | "grades"

export const MCP_TOOL_CATEGORIES: Record<McpToolName, McpToolCategory> = {
  list_semesters: "catalog",
  search_modules: "catalog",
  get_module: "catalog",
  get_module_indexes: "catalog",
  get_vacancies: "catalog",
  get_exam: "exams",
  list_exams: "exams",
  get_academic_calendar: "calendar",
  get_programme_au: "degree",
  check_degree_progress: "degree",
  plan_timetable: "timetable",
  calculate_cgpa_targets: "grades",
  project_cgpa: "grades",
  get_fgo_rules: "grades",
  optimise_fgo: "grades"
}

export const MCP_TOOLS = MCP_TOOL_NAMES.map((name) =>
  WEBMCP_TOOLS.find((tool) => tool.name === name)!
)
