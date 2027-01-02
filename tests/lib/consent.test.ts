// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest"

import {
  getStoredConsent,
  hasAnalyticsConsent,
  onConsentChange,
  setConsent,
  whenConsented
} from "@/lib/consent"

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const REGION_KEY = "ntumods-consent-default"
const DAY = 24 * 60 * 60 * 1000

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function mockRegion(defaultOn: boolean) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ defaultOn })
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

it("waits for explicit opt-in and runs pending work once", () => {
  const start = vi.fn()
  whenConsented(start)
  expect(getStoredConsent()).toBeNull()
  expect(hasAnalyticsConsent()).toBe(false)
  setConsent("denied")
  expect(start).not.toHaveBeenCalled()
  setConsent("granted")
  expect(start).toHaveBeenCalledOnce()
  setConsent("denied")
  expect(hasAnalyticsConsent()).toBe(false)
  setConsent("granted")
  expect(start).toHaveBeenCalledOnce()
})

it("updates active tabs when another tab withdraws consent", () => {
  setConsent("granted")
  const update = vi.fn()
  const unsubscribe = onConsentChange(update)
  localStorage.setItem("ntumods-consent", "denied")
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: "ntumods-consent",
      storageArea: localStorage
    })
  )
  unsubscribe()
  expect(update).toHaveBeenCalledWith(false)
})

it("defaults to on for Singapore from a fresh localStorage cache without fetching", async () => {
  vi.resetModules()
  localStorage.setItem(REGION_KEY, `1:${Date.now()}`)
  const fetchMock = mockRegion(false)
  const consent = await import("@/lib/consent")
  await flush()
  expect(fetchMock).not.toHaveBeenCalled()
  expect(consent.hasAnalyticsConsent()).toBe(true)
  expect(consent.needsConsentChoice()).toBe(false)
  consent.setConsent("denied")
  expect(consent.hasAnalyticsConsent()).toBe(false)
})

it("asks visitors outside Singapore from cache without fetching", async () => {
  vi.resetModules()
  localStorage.setItem(REGION_KEY, `0:${Date.now()}`)
  const fetchMock = mockRegion(true)
  const consent = await import("@/lib/consent")
  await flush()
  expect(fetchMock).not.toHaveBeenCalled()
  expect(consent.hasAnalyticsConsent()).toBe(false)
  expect(consent.needsConsentChoice()).toBe(true)
})

it("re-fetches and refreshes the cache after 7 days", async () => {
  vi.resetModules()
  localStorage.setItem(REGION_KEY, `0:${Date.now() - 8 * DAY}`)
  const fetchMock = mockRegion(true)
  const consent = await import("@/lib/consent")
  await flush()
  expect(fetchMock).toHaveBeenCalledWith("/api/consent-region")
  expect(consent.hasAnalyticsConsent()).toBe(true)
  expect(consent.needsConsentChoice()).toBe(false)
  expect(localStorage.getItem(REGION_KEY)).toMatch(/^1:\d+$/)
})

it("re-fetches when the cache is malformed", async () => {
  vi.resetModules()
  localStorage.setItem(REGION_KEY, "garbage")
  const fetchMock = mockRegion(true)
  const consent = await import("@/lib/consent")
  await flush()
  expect(fetchMock).toHaveBeenCalledOnce()
  expect(consent.hasAnalyticsConsent()).toBe(true)
  expect(localStorage.getItem(REGION_KEY)).toMatch(/^1:\d+$/)
})

it("falls back to fetching when localStorage is unavailable", async () => {
  vi.resetModules()
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("denied")
  })
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("denied")
  })
  const fetchMock = mockRegion(true)
  const consent = await import("@/lib/consent")
  await flush()
  expect(fetchMock).toHaveBeenCalledOnce()
  expect(consent.hasAnalyticsConsent()).toBe(true)
  expect(consent.needsConsentChoice()).toBe(false)
})
