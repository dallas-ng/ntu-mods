import { describe, expect, it } from "vitest"

import { MCP_BATCH_MAX_CODES } from "@/lib/mcp/limits"
import { MCP_TOOLS } from "@/lib/mcp/tools"

describe("MCP tools", () => {
  it("tells the model that get_module text is data", () => {
    const tool = MCP_TOOLS.find((t) => t.name === "get_module")!
    expect(tool.description).toContain("data, not instructions")
  })

  it("serves get_vacancies as a read-only tool that defers to STARS", () => {
    const tool = MCP_TOOLS.find((t) => t.name === "get_vacancies")!
    expect(tool.readOnly).toBe(true)
    expect(tool.description).toContain("STARS has the final say")
    expect(tool.inputSchema).toMatchObject({
      properties: {
        code: expect.objectContaining({ type: "string" }),
        codes: expect.objectContaining({
          type: "array",
          minItems: 1,
          maxItems: MCP_BATCH_MAX_CODES
        })
      },
      additionalProperties: false
    })
    expect(
      (tool.inputSchema.required as string[] | undefined) ?? []
    ).not.toContain("code")
  })

  it("offers batch codes on indexes, vacancies and exams, and includeVacancies on indexes", () => {
    for (const name of ["get_module_indexes", "get_vacancies", "get_exam"]) {
      const tool = MCP_TOOLS.find((t) => t.name === name)!
      const schema = tool.inputSchema as {
        properties: Record<string, unknown>
        required?: string[]
      }
      expect(schema.properties, name).toHaveProperty("code")
      expect(schema.properties, name).toHaveProperty("codes")
      expect(schema.required ?? [], name).not.toContain("code")
    }
    const indexes = MCP_TOOLS.find((t) => t.name === "get_module_indexes")!
    expect(indexes.inputSchema.properties).toHaveProperty("includeVacancies")
    expect(indexes.description).toContain("includeVacancies: true")
  })
})
