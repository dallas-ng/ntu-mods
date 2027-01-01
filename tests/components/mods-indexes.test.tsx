// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest"

import { CURRENT_SEM } from "@/lib/semester-terms"

const index = (day: number): Index[] => [
  {
    key: "1",
    type: "LAB",
    group: "1",
    day,
    time: "1430-1720",
    venue: "A",
    remarks: "",
    duration: 4
  }
]

const mount = async (
  code: string,
  indexes: Record<string, Index[]>,
  vacancies: Record<string, [number, number]>
) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("/api/vacancies/")
        ? new Response(
            JSON.stringify({
              semester: CURRENT_SEM,
              courses: { [code]: { at: Date.now(), indexes: vacancies } }
            })
          )
        : new Response(null, { status: 404 })
    )
  )
  const { fetchModulePageVacancies } = await import("@/hooks/use-vacancies")
  const { default: ModsIndexes } =
    await import("@/components/mods/mods-indexes")
  const root = document.createElement("div")
  document.body.append(root)
  const react = createRoot(root)
  onTestFinished(async () => {
    await act(async () => react.unmount())
    root.remove()
  })
  await act(async () =>
    react.render(
      <ModsIndexes
        moduleKey={code}
        semester={CURRENT_SEM}
        indexes={indexes}
        showVacancies
      />
    )
  )
  const before = root.textContent ?? ""
  await act(async () => {
    await fetchModulePageVacancies(code)
  })
  const rows = [...root.querySelectorAll("[data-index-panel=table] tbody tr")]
  const grid = root.querySelector("[data-index-panel=timetable]")
  return {
    before,
    rows: rows.map((row) => row.textContent ?? ""),
    row: rows,
    grid
  }
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

it("lists an index that only the vacancy page has", async () => {
  const { before, rows, grid } = await mount("AB5203", {}, { "00446": [9, 9] })
  // Not "no class times", which the vacancies would then contradict.
  expect(before).not.toContain("No class times listed for this semester")
  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain("00446")
  expect(rows[0]).toContain("No class times listed")
  expect(rows[0]).toContain("9 left")
  expect(grid?.textContent).toContain("1 index has no class times")
})

it("adds such an index after the others, without a swap or a place on the grid", async () => {
  const { rows, row, grid } = await mount(
    "MA1700",
    { "23086": index(1), "23087": index(2) },
    { "23086": [1, 0], "23087": [0, 0], "23397": [0, 0] }
  )
  expect(rows.map((text) => /\d{5}/.exec(text)?.[0])).toEqual([
    "23086",
    "23087",
    "23397"
  ])
  const swaps = row.map((r) => r.querySelectorAll("a, td:last-child *").length)
  expect(swaps[0]).toBeGreaterThan(0)
  expect(swaps[2]).toBe(0)
  expect(grid?.textContent).toContain("23086")
  expect(grid?.textContent).not.toContain("23397")
  expect(grid?.textContent).toContain("1 index has no class times")
})
