import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

import { MODULE_FACULTY } from "@/lib/module-constants"
import { buildOpenApi } from "@/lib/openapi"

/**
 * Pipelines/formats.json is the one description of every data file.
 * scraper/formats.py holds the files to it. Here the site's types and the
 * public API document are held to it, so none of them can drift from the data.
 */

const ROOT = path.resolve(__dirname, "../..")

interface Schema {
  $ref?: string
  type?: string | string[]
  enum?: string[]
  examples?: string[]
  items?: Schema
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean | Schema
}
const formats: {
  files: Record<string, Schema>
  $defs: Record<string, Schema>
} = JSON.parse(readFileSync(path.join(ROOT, "pipelines/formats.json"), "utf8"))

/** Where the type of each definition lives. */
const TYPE_FILES = [
  "src/types/index.d.ts",
  "src/lib/academic-calendar.ts",
  "src/lib/programme-au-buckets.ts",
  "src/lib/programme-au-categories.ts",
  "src/lib/server/data-updates.ts",
  "src/lib/server/db/types.ts",
  "src/lib/venue-map.ts",
  "src/types/data.ts",
  "src/types/mods.ts"
]

/**
 * Shapes of text and number lists, which TypeScript writes as string and
 * number[].
 */
const NO_TYPE = [
  "ClockTime",
  "IsoDate",
  "Line",
  "Lines",
  "SemesterCode",
  "Shapes"
]

/** Fields the site adds to a record after reading it. */
const SITE_ONLY: Record<string, string[]> = {
  // A slot of a custom block.
  Index: ["isCustom"]
}

/** What a type leaves out on purpose. */
const KNOWN_DIFFERENCES: Record<string, Record<string, Shape>> = {
  // Classes up to 2025 Semester 1 can hold null, which every reader treats as 0.
  Index: { day: "number" },
  // The list of schools stays in MODULE_FACULTY.
  AllModule: { faculty: union(["", ...Object.keys(MODULE_FACULTY)]) },
  CourseOffering: { faculty: union(["", ...Object.keys(MODULE_FACULTY)]) }
}

type Shape = string | { [key: string]: Shape }

/** Both sides in one notation: "string", "a | b", { list: … }, { "field?": … }. */
function union(shapes: Shape[]): Shape {
  const parts = [...new Set(shapes.map((s) => JSON.stringify(s)))].sort()
  return parts.length === 1 ? shapes[0] : parts.join(" | ")
}

function schemaShape(schema: Schema): Shape {
  if (schema.$ref) return definitionShape(schema.$ref.split("/")[2])
  const words = schema.enum ?? schema.examples
  if (words) return union(words)
  if (Array.isArray(schema.type)) {
    return union(schema.type.map((type) => schemaShape({ ...schema, type })))
  }
  if (schema.type === "integer") return "number"
  if (schema.type === "array") return { list: schemaShape(schema.items ?? {}) }
  if (schema.type !== "object") return schema.type ?? "unknown"
  if (typeof schema.additionalProperties === "object")
    return { "any key": schemaShape(schema.additionalProperties) }
  return Object.fromEntries(
    Object.entries(schema.properties ?? {}).map(([name, field]) => [
      schema.required?.includes(name) ? name : `${name}?`,
      schemaShape(field)
    ])
  )
}

function definitionShape(name: string): Shape {
  const shape = schemaShape(formats.$defs[name])
  return typeof shape === "string"
    ? shape
    : { ...shape, ...KNOWN_DIFFERENCES[name] }
}

const program = ts.createProgram(
  TYPE_FILES.map((file) => path.join(ROOT, file)),
  {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    lib: ["lib.es2022.d.ts"],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { "@/*": [path.join(ROOT, "src/*")] }
  }
)
const checker = program.getTypeChecker()

/** The interface or type alias of this name in TYPE_FILES. */
function typeNamed(name: string): ts.Type | undefined {
  for (const file of TYPE_FILES) {
    const source = program.getSourceFile(path.join(ROOT, file))
    const node = source?.statements.find(
      (s) =>
        (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) &&
        s.name.text === name
    )
    if (node) return checker.getTypeAtLocation(node)
  }
}

function typeShape(type: ts.Type): Shape {
  if (type.isUnion()) {
    const parts = type.types.filter((t) => !(t.flags & ts.TypeFlags.Undefined))
    const booleans = parts.filter((t) => t.flags & ts.TypeFlags.BooleanLiteral)
    const rest = parts.filter((t) => !booleans.includes(t))
    return union([
      ...(booleans.length > 0 ? ["boolean"] : []),
      ...rest.map((t) => typeShape(t))
    ])
  }
  if (type.isStringLiteral()) return type.value
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const items = checker.getTypeArguments(type as ts.TypeReference)
    return { list: union(items.map(typeShape)) }
  }
  const key = type.getStringIndexType()
  if (key) return { "any key": typeShape(key) }
  if (!(type.flags & ts.TypeFlags.Object)) return checker.typeToString(type)
  const siteOnly = SITE_ONLY[type.getSymbol()?.name ?? ""]
  return Object.fromEntries(
    type
      .getProperties()
      .filter((field) => !siteOnly?.includes(field.name))
      .map((field) => [
        field.flags & ts.SymbolFlags.Optional ? `${field.name}?` : field.name,
        typeShape(checker.getTypeOfSymbol(field))
      ])
  )
}

describe("pipelines/formats.json", () => {
  it("covers every data file once", () => {
    const files = execFileSync("git", ["ls-files", "src/data"], {
      cwd: ROOT,
      encoding: "utf8"
    })
      .split("\n")
      .filter((file) => file.endsWith(".json"))
    const patterns = Object.keys(formats.files).filter((pattern) =>
      pattern.startsWith("src/")
    )
    const owners = (file: string) =>
      patterns.filter((pattern) =>
        new RegExp(
          `^${pattern
            .replaceAll(".", "\\.")
            .replaceAll("*", "[^/]*")
            .replaceAll("?", "[^/]")}$`
        ).test(file)
      )
    expect(files.length).toBeGreaterThan(100)
    expect(files.filter((file) => owners(file).length !== 1)).toEqual([])
  })

  it.each(Object.keys(formats.$defs).filter((name) => !NO_TYPE.includes(name)))(
    "%s has the same fields in TypeScript",
    (name) => {
      const type = typeNamed(name)
      expect(type, `no type called ${name} in TYPE_FILES`).toBeDefined()
      expect(typeShape(type as ts.Type)).toEqual(definitionShape(name))
    }
  )
})

describe("the public API document", () => {
  const { schemas } = buildOpenApi({
    indexSemester: "2026_2",
    examSemester: "2026_2"
  }).components
  /** The type of each field. The document says nothing of required or examples. */
  const fields = (schema: Schema) =>
    Object.fromEntries(
      Object.entries(schema.properties ?? {}).map(([name, field]) => [
        name,
        schemaShape({
          ...field,
          examples: undefined,
          items: field.items && { ...field.items, enum: undefined }
        })
      ])
    )
  const lists = {
    ...schemas,
    ModuleListItem: schemas.ModuleList.properties.modules.items
  }

  it.each([
    ["ClassSlot", "Index"],
    ["Exam", "Exam"],
    ["ModuleListItem", "AllModule"],
    ["ProgrammeAuCohort", "ProgrammeAuCohortMeta"]
  ] as const)("describes %s as the files hold it", (documented, name) => {
    expect(fields(lists[documented])).toEqual(fields(formats.$defs[name]))
  })
})
