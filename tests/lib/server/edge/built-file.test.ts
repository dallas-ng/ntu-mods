import { env } from "cloudflare:workers"
import { afterEach, describe, expect, it, vi } from "vitest"

import { readCourse, readLatestCourse } from "@/lib/server/edge/built-file"
import type { CourseLatestFile } from "@/types/data"

import { testCourse, testOffering } from "../../../fixtures/course-file"

const assets = (reply: () => Response) => {
  const fetch = vi.fn(async (_url: string) => reply())
  env.ASSETS = { fetch } as unknown as typeof env.ASSETS
  return fetch
}
const original = env.ASSETS
afterEach(() => {
  env.ASSETS = original
})

const testLatestCourse = (): CourseLatestFile => ({
  latest: testOffering(),
  otherSemesters: [],
  requires: [],
  requiredBy: [],
  titles: {},
  related: []
})

describe("readCourse", () => {
  it("reads one file", async () => {
    const fetch = assets(() => Response.json(testCourse()))
    expect(await readCourse("SC1003")).toEqual(testCourse())
    expect(fetch.mock.calls).toEqual([
      ["https://assets/data/api/courses/SC1003.json"]
    ])
  })

  it("is null for a code with no file, and asks nothing for a bad one", async () => {
    const fetch = assets(() => new Response(null, { status: 404 }))
    expect(await readCourse("ZZ9999")).toBeNull()
    expect(await readCourse("../modules")).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("fails when the file cannot be read", async () => {
    assets(() => new Response(null, { status: 500 }))
    await expect(readCourse("SC1003")).rejects.toThrow("HTTP 500")
  })
})

describe("readLatestCourse", () => {
  it("reads one slim file", async () => {
    const fetch = assets(() => Response.json(testLatestCourse()))
    expect(await readLatestCourse("SC1003")).toEqual(testLatestCourse())
    expect(fetch.mock.calls).toEqual([
      ["https://assets/data/api/courses-latest/SC1003.json"]
    ])
  })

  it("is null for a code with no file, and asks nothing for a bad one", async () => {
    const fetch = assets(() => new Response(null, { status: 404 }))
    expect(await readLatestCourse("ZZ9999")).toBeNull()
    expect(await readLatestCourse("../modules")).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("fails when the file cannot be read", async () => {
    assets(() => new Response(null, { status: 500 }))
    await expect(readLatestCourse("SC1003")).rejects.toThrow("HTTP 500")
  })
})
