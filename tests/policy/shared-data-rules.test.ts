import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Each fact about the course data is worked out in one shared file. This fails
 * when another file writes its own copy, which is how two pages come to
 * disagree. Failing? Import what `use` names. If the match is not a copy, add
 * the file to `allow` with the reason.
 */

interface Rule {
  name: string
  pattern: RegExp
  /** The files that hold the rule. */
  home: string[]
  /** What to import instead. */
  use: string
  /** Files that look like a copy and are not, with why. */
  allow?: Record<string, string>
  /** Copies the pattern must catch. */
  catches: string[]
}

const SEMESTER_TERMS = "src/lib/semester-terms.ts"
const SEMESTERS = "src/lib/semesters.ts"
const FORMAT = "src/lib/format.ts"
const CONSTANTS = "src/lib/module-constants.ts"
const MODULE_CODE = "src/lib/module-code.ts"
const LABELS = "src/lib/module-labels.ts"

const RULES: Rule[] = [
  {
    name: "a semester key put together or taken apart",
    pattern:
      /\$\{[^}]*year[^}]*\}[_;]\$\{|\b\w*year\b\s*\+\s*["'][_;]["']|\.(?:split|join)\(\s*["'][_;]["']\s*\)|\.replace\(\s*["'][_;]["'],\s*["'][_;]["']\s*\)/i,
    home: [SEMESTER_TERMS],
    use: `semKey, semCode, codeToSem, semToCode, parseSem or parseSemesterCode from ${SEMESTER_TERMS}`,
    allow: {
      "src/lib/course-rules.ts": "NTU's programme keys, such as CSC;;1;F"
    },
    catches: [
      "const sem = `${year}_${semester}`",
      "const code = `${s.latestYear};${s.latestSemester}`",
      'code: s.year + ";" + s.semester',
      'const [year, semester] = code.split(";")',
      'sem.replace("_", ";")'
    ]
  },
  {
    name: "a list of semester types",
    pattern: /\[12ST\]|1\|2\|S\|T|["']2["'],\s*["']S["'],\s*["']T["']/,
    home: ["src/config/semester-terms.json", SEMESTER_TERMS],
    use: `TERM_CODES or TERM_PATTERN from ${SEMESTER_TERMS}`,
    catches: ["/^\\d{4}_[12ST]$/", '["1", "2", "S", "T"]', "(1|2|S|T)"]
  },
  {
    name: "a semester or academic year name",
    pattern: /AY\$\{|(?:Semester |Sem |\bS)\$\{\w*\.?(?:semester|term)\w*\}/,
    home: [SEMESTER_TERMS, SEMESTERS],
    use: `formatAcademicYear, formatSemesterLong, formatSemesterShort, termNameLong or termNameShort from ${SEMESTERS}`,
    catches: ["`AY${year}`", "`Semester ${semester}`", "`S${s.semester}`"]
  },
  {
    name: "an own idea of which semester is current",
    pattern:
      /semestersWithOfferings\(\)\s*\[0\]|SEMESTERS\s*\[0\]|["'][^"'\n]*current-semester\.json["']|[!=]==\s*current(?:Year|Semester)\b|\bis(?:Latest|Historical|Current|Past|Upcoming)\w*\??:\s*boolean/,
    home: [SEMESTER_TERMS],
    use: `CURRENT_SEMESTER, isCurrentSemester or semesterStatus from ${SEMESTER_TERMS} (docs/semesters.md)`,
    allow: {
      "src/types/mods.ts": "the flag in modules.json, set by the build",
      "src/components/module-card.tsx": "passes on the flag from modules.json",
      "src/components/mods/mods-view-tracker.tsx": "a name in our analytics",
      "src/lib/mcp/student-tools.ts": "picks the calendar of the current year",
      "scripts/og/sample-timetable.ts":
        "draws a semester whose classes are out",
      "scripts/cache-manifest.mjs":
        "skips current-semester.json when tracing og-versioned and archive-headers"
    },
    catches: [
      "const latest = json.semestersWithOfferings()[0]",
      'import current from "@/data/api/current-semester.json"',
      "year === currentYear && semester === currentSemester",
      "isHistorical?: boolean"
    ]
  },
  {
    name: "a list of weekdays or months",
    pattern:
      /["']Mon(?:day)?["'],\s*["']Tue(?:sday)?["']|["']Jan(?:uary)?["'],\s*["']Feb(?:ruary)?["']/,
    home: [FORMAT],
    use: `DAYS, SHORT_DAYS, dayName, MONTHS or SHORT_MONTHS from ${FORMAT}`,
    catches: [
      '["Mon", "Tue"]',
      '["",\n  "Monday",\n  "Tuesday"]',
      '["Jan", "Feb"]'
    ]
  },
  {
    name: "a list or name of class types",
    pattern:
      /["'](?:LEC|TUT)["'],\s*["'](?:LEC|TUT|LAB|SEM)["']|\b(?:LEC|TUT|SEM|DES|PRJ):\s*["'](?:Lecture|Tutorial|Seminar|Design|Project)/,
    home: [CONSTANTS],
    use: `INDEX_TYPES or COURSE_TYPE from ${CONSTANTS}, and getIndexType to read a class`,
    allow: {
      "src/lib/webmcp/definitions.ts": "an example in a tool's description"
    },
    catches: ['["LEC", "TUT", "LAB"]', '{ LEC: "Lecture", TUT: "Tutorial" }']
  },
  {
    name: "a list or name of module categories",
    pattern:
      /["'](?:CORE|GLOAD|MLOAD)["'],\s*["'](?:CORE|GLOAD|BDE|MLOAD|GERP)["']|\b(?:GLOAD|MLOAD|GERP):\s*["']/,
    home: [CONSTANTS],
    use: `MODULE_TYPES or MODULE_CATEGORY from ${CONSTANTS}`,
    allow: {
      "src/lib/openapi.ts": "example answers in the API document",
      "src/lib/filter-modules.ts": "which category a list is grouped under"
    },
    catches: ['["CORE", "GLOAD", "MLOAD"]', '{ GLOAD: "BDE" }']
  },
  {
    name: "a check of whether a module is a BDE",
    pattern: /(?:includes|has)\(\s*["'](?:GLOAD|BDE)["']\s*\)/,
    home: [LABELS],
    use: `isBde or shownCategories from ${LABELS}`,
    allow: { "src/lib/course-rules.ts": "reads the tag from NTU's keys" },
    catches: ['m.categories.includes("GLOAD")']
  },
  {
    name: "a pattern for a module code",
    pattern:
      /\[A-Z(?:a-z)?\](?:\{\d(?:,\d)?\}|\+|\*)?(?:\\+s\??)?\\+d|\[A-Z(?:a-z)?0-9\]\{2,12\}/,
    home: [MODULE_CODE],
    use: `MODULE_CODE_RE, MODULE_CODE_PATTERN or MODULE_CODE_INPUT from ${MODULE_CODE}`,
    allow: {
      "src/lib/fgo.ts":
        "transcript rows with no module (BDE1), and a loose match for reports on files it cannot read",
      "src/lib/module-topics.ts": "picks the language courses by their code"
    },
    catches: [
      "/^[A-Z]{2,5}\\d{1,4}[A-Z]?$/",
      '"[A-Z]{2,3}\\\\d{2,4}[A-Z]?"',
      "/^[A-Z0-9]{2,12}$/",
      "/[A-Z]+\\d+/"
    ]
  },
  {
    name: "a module's prefix or level taken from its code",
    pattern:
      /\.code\.(?:slice|substring|substr|charAt|match)\(|\bcode\.(?:slice|substring|substr)\(\s*\d\s*(?:,\s*\d\s*)?\)|\bcode\.(?:charAt|match)\(|\bcode\[\d\]|\^\[A-Z\]\+/,
    home: [MODULE_CODE],
    use: `getModulePrefix, getModuleLevel or groupByPrefix from ${MODULE_CODE}`,
    allow: {
      "scripts/og/generate.mts": "what a visitor types to search, on a card",
      "src/lib/og/cards.ts": "the rest of a code after the part searched for"
    },
    catches: [
      "const level = code.slice(2, 3)",
      "module.code.match(/[A-Z]+/)",
      "m.code[2]",
      "/^[A-Z]+/.exec(value)"
    ]
  },
  {
    name: "exam time text",
    pattern: /start_time\}[^`\n]*\$\{[^}\n]*end_time\}/,
    home: [FORMAT],
    use: `formatExam or formatExamTime from ${FORMAT}`,
    catches: ["`${exam.date}, ${exam.start_time} - ${exam.end_time}`"]
  },
  {
    name: "reading or writing a class's teaching weeks",
    pattern: /Teaching(?: |\\s[+*]?)Wk[^"'`\n]*[\\(]|`Wk\$\{/,
    home: ["src/lib/teaching-weeks.ts"],
    use: "src/lib/teaching-weeks.ts",
    catches: [
      "`Wk${weeks}`",
      "/Teaching Wk(\\d+)/",
      "/^Teaching\\s+Wk\\s*([\\d,-]+)$/"
    ]
  },
  {
    name: "the time in Singapore",
    pattern: /Asia\/Singapore/,
    home: ["src/lib/singapore-time.ts"],
    use: "src/lib/singapore-time.ts",
    catches: ['timeZone: "Asia/Singapore"']
  },
  {
    name: "a count written with commas",
    pattern: /\.toLocaleString\(\s*(?:["']en-\w+["']\s*)?\)/,
    home: [FORMAT],
    use: `formatCount from ${FORMAT}`,
    catches: ['n.toLocaleString("en-US")', "views.toLocaleString()"]
  },
  {
    name: "AU kept as text, or written on a page by hand",
    pattern:
      /\bau\??:\s*string\b|\b(?:parseFloat|Number|String)\((?:[^()\n]|\([^()\n]*\))*\bau\b|\\?\.0\$\/|endsWith\(\s*["']\.0["']|[aA]u\.toFixed\(|\.au\}\s*AU\b|isInteger\((\w+)\)\s*\?\s*String\(\1\)/,
    home: [FORMAT],
    use: `the number as it is, and formatAu from ${FORMAT} to show it`,
    allow: {
      "src/lib/data-files.ts": "copies browsers saved while AU was text",
      "src/lib/packed-modules.ts": "a packed list is all text",
      "src/components/topic-pages/topic-module-list.tsx": "its menu's value",
      "src/lib/fgo.ts": "reads a transcript, which is text",
      "src/lib/mcp/validate.ts": "checks what an agent sends"
    },
    catches: [
      "  au: string",
      "Number(module.au) || 0",
      'parseFloat(byCode.get(code)?.au ?? "0")',
      'module.au.replace(/\\.0$/, "")',
      'au.endsWith(".0") ? au.slice(0, -2) : au',
      "{totalAu.toFixed(1)}",
      "`${module.au} AU`",
      "Number.isInteger(value) ? String(value) : value.toFixed(1)"
    ]
  },
  {
    name: "loading a data file in the browser",
    pattern: /\b(?:fetch|fetchCachedJson)(?:<[^>]*>)?\(\s*["'`]\/data\/api\//,
    home: ["src/lib/data-files.ts"],
    use: "src/lib/data-files.ts, with useDataFile in a component",
    catches: [
      'fetch("/data/api/modules.json")',
      "fetchCachedJson<ModulesFile>(`/data/api/exams/${sem}.json`)"
    ]
  },
  {
    name: "a course field's name, label or column",
    pattern:
      /not_offered_as_\w+|not_available_\w+|["'`](?:Not Offered As|Not Available (?:To|As))/,
    home: ["src/lib/course-fields.ts"],
    use: "src/lib/course-fields.ts",
    catches: ["row.not_offered_as_bde", '"Not Available To Programme"']
  }
]

const ROOT = path.resolve(__dirname, "../..")
const FOLDERS = ["src", "scripts", "archive"]
const COMMENT = /^\s*(?:\/\/|\/?\*|\{\/\*)/

/** Every file of code, with its comment lines left blank. */
const FILES = new Map(
  execFileSync(
    "git",
    ["ls-files", "-co", "--exclude-standard", "--", ...FOLDERS],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }
  )
    .split("\n")
    .filter((file) => /\.(?:tsx?|mts|mjs|astro)$/.test(file))
    .filter((file) => existsSync(path.join(ROOT, file)))
    .map((file) => {
      const lines = readFileSync(path.join(ROOT, file), "utf8").split("\n")
      return [
        file,
        lines.map((line) => (COMMENT.test(line) ? "" : line)).join("\n")
      ]
    })
)

/** "src/x.ts:12: the matching text", for each match. */
const matches = (pattern: RegExp, file: string) => {
  const text = FILES.get(file) ?? ""
  return [
    ...text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))
  ].map((match) => {
    const line = text.slice(0, match.index).split("\n").length
    return `${file}:${line}: ${match[0]}`
  })
}

describe("one shared rule for each fact about the data", () => {
  it.each(RULES)("no copy of $name", ({ pattern, home, use, allow }) => {
    const copies = [...FILES.keys()]
      .filter((file) => !home.includes(file) && !allow?.[file])
      .flatMap((file) => matches(pattern, file))
    expect(copies, `Use ${use}.`).toEqual([])
  })

  it.each(RULES)("still notices $name", ({ pattern, catches }) => {
    expect(catches.filter((text) => !pattern.test(text))).toEqual([])
  })

  it("names only files that exist and still need it", () => {
    const stale = RULES.flatMap(({ name, pattern, home, allow = {} }) =>
      [
        ...home.filter((file) => !existsSync(path.join(ROOT, file))),
        ...Object.keys(allow).filter((file) => !matches(pattern, file).length)
      ].map((file) => `${name}: ${file}`)
    )
    expect(stale).toEqual([])
  })
})
