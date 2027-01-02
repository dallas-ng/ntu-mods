/**
 * Stale chunk auto-reload (stale-chunk-reload.spec.ts)
 *
 * Tests: real Chromium recovery when stale HTML (from an unpurged cross-version
 * edge cache or a stale browser reload) points to deleted /_astro/* chunks.
 * Runs against the real built pages, Astro's <astro-island> runtime, and
 * StaleChunkReload.astro — no mocked window/document/fetch.
 */

import { expect, test } from "./fixtures"
import { BASE_URL } from "./lib/urls"

const SWAP_CHUNK_RE = /\/_astro\/swap-page\.[^"'\s)]+\.js/g
const TIMETABLE_CHUNK_RE = /\/_astro\/timetable-page-content\.[^"'\s)]+\.js/g

test.describe("Stale chunk reload", () => {
  test("recovers in all three scenarios", async ({ dark }) => {
    const recoversViaCb = async () => {
      const page = await dark.newPage()
      try {
        const liveRes = await page.request.get(`${BASE_URL}/index-marketplace`)
        expect(liveRes.ok()).toBe(true)
        const liveHtml = await liveRes.text()
        expect(liveHtml).toMatch(SWAP_CHUNK_RE)

        const staleChunk = "/_astro/swap-page.STALE000.js"
        const staleHtml = liveHtml.replace(SWAP_CHUNK_RE, staleChunk)

        let staleChunkHits = 0
        let bustNavigations = 0

        await page.route("**/*", async (route) => {
          const req = route.request()
          const url = new URL(req.url())
          if (url.origin !== new URL(BASE_URL).origin) {
            await route.fallback()
            return
          }
          if (url.pathname === staleChunk) {
            staleChunkHits += 1
            await route.fulfill({
              status: 404,
              contentType: "text/plain; charset=utf-8",
              headers: { "Cache-Control": "no-store" },
              body: "Not Found"
            })
            return
          }
          if (url.pathname === "/index-marketplace") {
            if (url.searchParams.has("_cb")) {
              if (req.isNavigationRequest()) bustNavigations += 1
              await route.fulfill({
                status: 200,
                contentType: "text/html; charset=utf-8",
                body: liveHtml
              })
              return
            }
            // Simulate unpurged Cloudflare cross_version_cache serving old HTML.
            await route.fulfill({
              status: 200,
              contentType: "text/html; charset=utf-8",
              body: staleHtml
            })
            return
          }
          await route.continue()
        })

        await page.goto(`${BASE_URL}/index-marketplace?tab=browse#top`)

        // Astro retries the missing chunk once after 1s, then fires
        // astro:hydration-error. StaleChunkReload probes ?_cb=, replaces to it,
        // strips _cb, and the real island hydrates (removing the `ssr` attr).
        const swapIsland = page.locator(
          'astro-island[component-url*="/_astro/swap-page."]'
        )
        await expect(swapIsland).not.toHaveAttribute("ssr", "", {
          timeout: 10_000
        })
        expect(staleChunkHits).toBeGreaterThanOrEqual(2)
        expect(bustNavigations).toBe(1)
        expect(page.url()).toBe(`${BASE_URL}/index-marketplace?tab=browse#top`)
      } finally {
        await page.close()
      }
    }

    const escalatesToReplace = async () => {
      const page = await dark.newPage()
      try {
        const liveRes = await page.request.get(`${BASE_URL}/timetable`)
        expect(liveRes.ok()).toBe(true)
        const liveHtml = await liveRes.text()
        expect(liveHtml).toMatch(TIMETABLE_CHUNK_RE)

        const staleChunk = "/_astro/timetable-page-content.STALE000.js"
        const staleHtml = liveHtml.replace(TIMETABLE_CHUNK_RE, staleChunk)

        let normalNavigations = 0
        let bustNavigations = 0

        await page.route("**/*", async (route) => {
          const req = route.request()
          const url = new URL(req.url())
          if (url.origin !== new URL(BASE_URL).origin) {
            await route.fallback()
            return
          }
          if (url.pathname === staleChunk) {
            await route.fulfill({
              status: 404,
              contentType: "text/plain; charset=utf-8",
              headers: { "Cache-Control": "no-store" },
              body: "Not Found"
            })
            return
          }
          if (url.pathname === "/timetable") {
            if (url.searchParams.has("_cb")) {
              if (req.isNavigationRequest()) bustNavigations += 1
              await route.fulfill({
                status: 200,
                contentType: "text/html; charset=utf-8",
                body: liveHtml
              })
              return
            }
            if (req.isNavigationRequest()) {
              // Both initial load and location.reload() hit stale HTML.
              normalNavigations += 1
              await route.fulfill({
                status: 200,
                contentType: "text/html; charset=utf-8",
                body: staleHtml
              })
              return
            }
            // Probe fetch() hits a purged PoP, causing stage 1 location.reload().
            await route.fulfill({
              status: 200,
              contentType: "text/html; charset=utf-8",
              body: liveHtml
            })
            return
          }
          await route.continue()
        })

        await page.goto(`${BASE_URL}/timetable`)

        const timetableIsland = page.locator(
          'astro-island[component-url*="/_astro/timetable-page-content."]'
        )
        await expect(timetableIsland).not.toHaveAttribute("ssr", "", {
          timeout: 12_000
        })
        // Initial load + stage-1 reload both landed on stale HTML, then stage-2
        // _cb replace broke out and hydrated.
        expect(normalNavigations).toBe(2)
        expect(bustNavigations).toBe(1)
        expect(page.url()).toBe(`${BASE_URL}/timetable`)
      } finally {
        await page.close()
      }
    }

    const doesNotReloadSameBuild = async () => {
      const page = await dark.newPage()
      try {
        let navigations = 0
        await page.route("**/*", async (route) => {
          const req = route.request()
          const url = new URL(req.url())
          if (url.origin !== new URL(BASE_URL).origin) {
            await route.fallback()
            return
          }
          if (
            url.pathname === "/index-marketplace" &&
            req.isNavigationRequest()
          ) {
            navigations += 1
          }
          if (/^\/_astro\/swap-page\.[^/]+\.js$/.test(url.pathname)) {
            await route.fulfill({
              status: 404,
              contentType: "text/plain; charset=utf-8",
              body: "Not Found"
            })
            return
          }
          await route.continue()
        })

        await page.goto(`${BASE_URL}/index-marketplace`)
        // Wait past Astro's 1s import retry + StaleChunkReload's probe.
        await page.waitForTimeout(2_500)
        expect(navigations).toBe(1)
      } finally {
        await page.close()
      }
    }

    await Promise.all([
      recoversViaCb(),
      escalatesToReplace(),
      doesNotReloadSameBuild()
    ])
  })
})
