import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { afterEach, expect, it, vi } from "vitest"

import { checkRouter, clearOldRoutes } from "@/lib/server/walks"
import { ROUTE_CACHE_VERSION } from "@/lib/walk-route"

import { d1 } from "../../fixtures/d1"

afterEach(() => vi.unstubAllGlobals())

it("deletes only the routes saved under an older map", async () => {
  const db = new DatabaseSync(":memory:")
  db.exec(readFileSync("db/migrations/0004_walks.sql", "utf8"))
  const save = db.prepare("INSERT INTO walks (key, v, route) VALUES (?, ?, ?)")
  save.run("old", "old map", "{}")
  save.run("new", ROUTE_CACHE_VERSION, "{}")
  expect(await clearOldRoutes(d1(db))).toBe(1)
  expect(db.prepare("SELECT key FROM walks").all()).toEqual([{ key: "new" }])
})

it("checks MazeMap with a route whose length is known", async () => {
  const answer = (metres: number) =>
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            path: {
              features: metres
                ? [
                    {
                      geometry: { coordinates: [[103.68, 1.34]] },
                      properties: {
                        m: metres,
                        z: 1,
                        timeEstimateSeconds: 900,
                        flags: []
                      }
                    }
                  ]
                : []
            }
          })
        )
    )
  answer(769)
  await expect(checkRouter()).resolves.toBeUndefined()
  answer(12)
  await expect(checkRouter()).rejects.toThrow("12 m")
  answer(0)
  await expect(checkRouter()).rejects.toThrow("no route")
  vi.stubGlobal("fetch", async () => new Response("", { status: 503 }))
  await expect(checkRouter()).rejects.toThrow("MazeMap 503")
})
