// @vitest-environment jsdom
import { BASE_URL } from "@/lib/constants"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from "vitest"

import type { Prefill } from "@/components/swap/utils"
import type { MatchContact, SwapBoard, SwapMe } from "@/lib/swap/types"

const track = vi.fn()

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })

const SIGNED_OUT: SwapMe = {
  signedIn: false,
  signInReady: true,
  turnstileSiteKey: null
}

const signedIn = (patch: object = {}): SwapMe => ({
  signedIn: true,
  onboarded: true,
  email: "me@e.ntu.edu.sg",
  name: null,
  telegram: null,
  telegramReady: true,
  autoAccept: false,
  autoAcceptPaused: false,
  contactLimit: null,
  expiresAt: Date.parse("2027-02-24T00:00:00+08:00"),
  requests: [],
  matches: [],
  ...patch
})

const match = (contact: MatchContact | null) => ({
  id: "m1",
  requestId: "r1",
  status: contact ? "accepted" : "proposed",
  give: { code: "SC2002", index: "10234" },
  get: { code: "SC2002", index: "10235" },
  iAccepted: !!contact,
  theyAccepted: !!contact,
  expiresAt: Date.now() + 3_600_000,
  closedAt: null,
  asking: false,
  assumed: false,
  canUndo: false,
  contact
})

const requestFor = (have: string, wants: string[], status = "open") => ({
  id: "r1",
  status,
  have: { code: "SC2002", index: have },
  wants: wants.map((index) => ({
    code: "SC2002",
    index,
    vacancyEmailedAt: null
  })),
  createdAt: 0
})

const SAM = { email: "them@e.ntu.edu.sg", telegram: null, name: "Sam" }

const BOARD: SwapBoard = {
  semester: "2026_2",
  phase: "add_drop",
  opensAt: 0,
  addDropAt: 0,
  closesAt: 0,
  offers: [],
  recentlyTaken: [
    {
      a: { code: "SC2002", index: "10234" },
      b: { code: "SC2002", index: "10235" },
      at: Date.now() - 5 * 60_000
    }
  ],
  stats: {}
}

/** `METHOD path` -> the response for it. */
let routes: Record<string, () => Response>
let calls: { key: string; body: unknown }[]
let unmount: () => Promise<void>

/** Generous, as CI is several times slower: a pass still takes no longer. */
const until = <T,>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 10_000 })

const load = async () => {
  vi.resetModules()
  // Real waits add up on a slow machine.
  const { SWAP_TIMING } = await import("@/lib/swap/config")
  SWAP_TIMING.signUpStepMs = 0
  const React = await import("react")
  const { createRoot } = await import("react-dom/client")
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  unmount = async () => {
    await React.act(async () => root.unmount())
    container.remove()
  }
  const settle = () =>
    React.act(async () => {
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
    })
  const render = async (element: React.ReactNode) => {
    await React.act(async () => root.render(element))
    await settle()
  }
  const find = <T extends Element = HTMLElement>(selector: string) =>
    document.querySelector<T & HTMLElement>(selector)!
  const click = async (target: string | Element) => {
    const el =
      typeof target !== "string"
        ? target
        : await until(async () => {
            const found =
              Array.from(document.querySelectorAll("button")).find(
                (b) => b.textContent === target
              ) ?? find(target)
            // Dialogs load on demand, so it may not be there yet.
            if (!found) await settle()
            expect(found, target).toBeTruthy()
            return found
          })
    await React.act(async () => (el as HTMLElement).click())
    await settle()
  }
  const type = async (selector: string, value: string) => {
    const input = find<HTMLInputElement>(selector)
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await settle()
  }
  return { React, render, settle, find, click, type }
}

const mySwaps = async () => {
  const tools = await load()
  const { default: MySwaps } = await import("@/components/swap/my-swaps")
  await tools.render(
    <MySwaps board={BOARD} boardFailed={false} requesting={false} />
  )
  return tools
}

/** The new request dialog, open. */
const onClose = vi.fn()
const newRequest = async (prefill: Prefill = { have: null, wants: [] }) => {
  const tools = await load()
  const { default: RequestDialog } =
    await import("@/components/swap/request-dialog")
  await tools.render(
    <RequestDialog
      open
      prefill={prefill}
      board={BOARD}
      boardFailed={false}
      onMine={() => {}}
      onClose={onClose}
    />
  )
  return tools
}

const swapPage = async (query: string) => {
  window.history.replaceState(null, "", `/index-marketplace${query}`)
  routes["GET /api/swaps/board"] = () => reply(BOARD)
  routes["GET /data/api/modules.json"] = () => reply({ modules: [] })
  const tools = await load()
  const { default: SwapPage } = await import("@/components/swap/swap-page")
  await tools.render(<SwapPage />)
  // Its parts load on demand.
  await until(async () => {
    await tools.settle()
    expect(
      [...document.querySelectorAll("button")].find(
        (b) => b.textContent === "New swap request"
      )!.disabled
    ).toBe(false)
  })
  return tools
}

const text = () => document.body.textContent ?? ""
const events = () => track.mock.calls.map(([name]) => name)
const sent = (key: string) => calls.filter((call) => call.key === key)

// The first load of the page takes seconds on CI, more than one test may take.
beforeAll(async () => {
  await import("react-dom/client")
  await import("@/components/swap/my-swaps")
  await import("@/components/swap/browse")
  await import("@/components/swap/request-dialog")
  await import("@/components/swap/swap-page")
  await import("@/components/swap/swap-dialog")
  await import("@/components/swap/indexes-dialog")
  // jsdom has none. The guide asks it whether to play its video.
  window.matchMedia ??= (query) =>
    Object.assign(new EventTarget(), {
      matches: query.includes("reduced-motion")
    }) as MediaQueryList
}, 60_000)

let run = 0

beforeEach(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const mine = ++run
  vi.doMock("@/lib/analytics", () => ({
    // Watching is tracked a moment later, which can be in the next test.
    track: (...args: unknown[]) => {
      if (mine === run) track(...args)
    },
    reportError: vi.fn(),
    setPageViewProperties: vi.fn()
  }))
  vi.doMock("@/lib/toast", () => ({
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
  }))
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  calls = []
  routes = {}
  // A visitor who has already seen the guide, unless a test says otherwise.
  localStorage.setItem("swap-guide-seen", "1")
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`
    calls.push({ key, body: init?.body && JSON.parse(init.body as string) })
    return routes[key]?.() ?? reply({})
  })
})

afterEach(async () => {
  await unmount()
  vi.unstubAllGlobals()
  track.mockReset()
  onClose.mockReset()
  localStorage.clear()
  sessionStorage.clear()
  // Files share one module cache and URL (isolate: false).
  window.history.replaceState(null, "", "/")
  vi.doUnmock("@/lib/analytics")
  vi.doUnmock("@/lib/toast")
  vi.resetModules()
})

/** Waits for a sign-up step to show. */
const shows = (settle: () => Promise<unknown>, expected: string) =>
  until(async () => {
    await settle()
    expect(text()).toContain(expected)
  })

describe("My swaps", () => {
  const request = requestFor("10234", ["10235"])

  it("steps from email to code to consent to the dashboard", async () => {
    let attempt = 0
    routes["GET /api/swaps/me"] = () => reply(SIGNED_OUT)
    routes["POST /api/swaps/auth/code"] = () => reply({ challengeId: "c1" })
    routes["POST /api/swaps/auth/verify"] = () =>
      attempt++ === 0
        ? reply({ error: "That code is not right." }, 400)
        : reply(signedIn({ onboarded: false }))
    routes["POST /api/swaps/me"] = () => reply(signedIn())
    const { find, click, type, settle } = await mySwaps()

    await type("[autocomplete=email]", "someone@gmail.com")
    await click("Email me a code")
    expect(text()).toContain("Leave out the @ part")
    expect(sent("POST /api/swaps/auth/code")).toHaveLength(0)

    await type("[autocomplete=email]", "me")
    expect(text()).not.toContain("Leave out the @ part")

    // Autofill and paste give the whole address.
    await type("[autocomplete=email]", "Me@E.NTU.EDU.SG")
    expect(find<HTMLInputElement>("[autocomplete=email]").value).toBe("Me")
    await click("Email me a code")
    expect(sent("POST /api/swaps/auth/code")[0].body).toEqual({
      email: "me@e.ntu.edu.sg",
      turnstileToken: null
    })
    await shows(settle, "Change email")
    expect(document.activeElement).toBe(find("[autocomplete=one-time-code]"))

    // The sixth digit submits; a wrong code signs nobody in.
    await type("[autocomplete=one-time-code]", "111111")
    await shows(settle, "That code is not right.")
    expect(events()).toEqual([
      "index_swap_code_requested",
      "index_swap_action_refused"
    ])

    // Editing a failed code does not auto-submit and burn attempts.
    await type("[autocomplete=one-time-code]", "111112")
    await type("[autocomplete=one-time-code]", "222222")
    expect(sent("POST /api/swaps/auth/verify")).toHaveLength(1)
    await click("Sign in")
    await shows(settle, "Set up Index Marketplace")
    expect(find("[role=checkbox]").getAttribute("aria-checked")).toBe("false")

    await click("Continue")
    expect(text()).toContain("Tick the box to continue.")
    expect(sent("POST /api/swaps/me")).toHaveLength(0)

    await click("[role=checkbox]")
    await click("Continue")
    expect(sent("POST /api/swaps/me")[0].body).toEqual({
      name: null,
      autoAccept: false,
      consent: true
    })
    await shows(settle, "No requests yet.")
    expect(track.mock.calls).toEqual([
      ["index_swap_code_requested"],
      ["index_swap_action_refused", { action: "auth/verify", status: 400 }],
      ["index_swap_signed_in", { onboarded: false }],
      ["index_swap_onboarded", { auto_accept: false, telegram: false }]
    ])
  })

  it("says when sign-in is not open", async () => {
    routes["GET /api/swaps/me"] = () =>
      reply({ ...SIGNED_OUT, signInReady: false })
    await mySwaps()
    expect(text()).toContain("Sign-in is not open yet.")
    expect(document.querySelector("[autocomplete=email]")).toBeNull()
  })

  it("posts a prefilled request", async () => {
    routes["GET /api/swaps/me"] = () => reply(signedIn())
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({ SC2002: { "10234": [], "10235": [] } })
    routes["POST /api/swaps/requests"] = () => reply(signedIn())
    const have = { code: "SC2002", index: "10234" }
    const wants = [{ code: "SC2002", index: "10235" }]
    const { click } = await newRequest({ have, wants })

    await click("Post request")
    expect(sent("POST /api/swaps/requests")[0].body).toEqual({ have, wants })
    expect(text()).toContain("Request posted")
    expect(text()).toMatch(/SC2002.*You have10234You want10235/)
    await click("Done")
    expect(onClose).toHaveBeenCalledWith(true)
    expect(events()).toEqual(["index_swap_request_posted"])
  })

  it("saves each setting by itself in the settings modal", async () => {
    routes["GET /api/swaps/me"] = () => reply(signedIn({ requests: [request] }))
    routes["POST /api/swaps/me"] = () =>
      reply(signedIn({ autoAccept: true, requests: [request] }))
    const { click, type } = await mySwaps()

    await click("Settings")
    // A name typed but not saved is kept, and not sent with the switch.
    await type("[autocomplete=given-name]", "Sam")
    await click("[role=switch]")
    expect(sent("POST /api/swaps/me")[0].body).toEqual({
      name: null,
      autoAccept: true,
      consent: true
    })
    expect(text()).toContain("a match and will accept it for you.")
    await click("Save")
    expect(sent("POST /api/swaps/me")[1].body).toEqual({
      name: "Sam",
      autoAccept: true,
      consent: true
    })
    expect(track.mock.calls).toEqual([
      [
        "index_swap_settings_changed",
        { setting: "auto_accept", enabled: true }
      ],
      ["index_swap_settings_changed", { setting: "name", enabled: true }]
    ])
  })

  it("puts the switch back when it could not be saved", async () => {
    routes["GET /api/swaps/me"] = () => reply(signedIn())
    routes["POST /api/swaps/me"] = () => reply({ error: "No luck." }, 500)
    const { click } = await mySwaps()
    await click("Settings")
    await click("[role=switch]")
    await click("[role=switch]")
    expect(
      document.querySelector("[role=switch]")?.getAttribute("aria-checked")
    ).toBe("false")
    // Trying again is not another refusal.
    expect(track.mock.calls).toEqual([
      ["index_swap_action_refused", { action: "me", status: 500 }]
    ])
    expect(document.querySelector("[role=dialog] [role=alert]")).not.toBeNull()
  })

  it("signs a new student in on the way to the form", async () => {
    routes["GET /api/swaps/me"] = () => reply(SIGNED_OUT)
    routes["POST /api/swaps/auth/code"] = () => reply({ challengeId: "c1" })
    routes["POST /api/swaps/auth/verify"] = () =>
      reply(signedIn({ onboarded: false }))
    routes["POST /api/swaps/me"] = () => reply(signedIn())
    const { click, type, settle } = await newRequest({
      have: null,
      wants: [{ code: "SC2002", index: "10235" }]
    })
    expect(text()).toContain("post your request for SC2002 10235")
    await type("[autocomplete=email]", "me@e.ntu.edu.sg")
    // The reply is instant, but the step still shows that it is sending.
    const { SWAP_TIMING } = await import("@/lib/swap/config")
    SWAP_TIMING.signUpStepMs = 600
    await click("Email me a code")
    expect(text()).toContain("Sending")
    SWAP_TIMING.signUpStepMs = 0
    await shows(settle, "Change email")
    await type("[autocomplete=one-time-code]", "111111")
    // Settings and consent come before the request.
    await shows(settle, "Accept matches for me")
    expect(text()).not.toContain("Post request")
    await click("[role=checkbox]")
    await click("Continue")
    await shows(settle, "Post request")
    await click("Order (1)")
    expect(text()).toContain("10235")
  })

  it("opens a new request over the tab they are on", async () => {
    routes["GET /api/swaps/me"] = () => reply(signedIn({ requests: [request] }))
    const { click, find, settle } = await swapPage("?tab=mine")
    const opened = () =>
      until(async () => {
        await settle()
        expect(find("[role=dialog] form")).not.toBeNull()
      })
    expect(find("form")).toBeNull()
    await click("New swap request")
    await opened()
    expect(window.location.search).toBe("?tab=mine")
    // The request behind it has a Cancel too.
    await click(
      [...find("[role=dialog]").querySelectorAll("button")].find(
        (b) => b.textContent === "Cancel"
      )!
    )
    expect(find("[role=dialog]")).toBeNull()
  })

  it("keeps the sign-in card behind the new request dialog", async () => {
    routes["GET /api/swaps/me"] = () => reply(SIGNED_OUT)
    const { click, settle } = await swapPage("?tab=mine")
    const emails = () => [...document.querySelectorAll("[autocomplete=email]")]
    await click("New swap request")
    await until(async () => {
      await settle()
      expect(emails()).toHaveLength(2)
    })
    expect(new Set(emails().map((input) => input.id)).size).toBe(2)
  })

  it("shows the guide once to someone new on Browse", async () => {
    localStorage.removeItem("swap-guide-seen")
    routes["GET /api/swaps/me"] = () => reply(SIGNED_OUT)
    const { React, click, find, settle } = await swapPage("")
    await until(async () => {
      await settle()
      expect(find("[role=dialog]").textContent).toContain(
        "How Index Marketplace works"
      )
    })
    expect(find("[role=dialog]").textContent).toContain(
      "Pick yours, then the times or indexes you want."
    )
    // Only Got it closes it, and only that counts as having seen it.
    expect(document.querySelector("[data-slot=dialog-close]")).toBeNull()
    await React.act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true
        })
      )
    })
    expect(find("[role=dialog]")).not.toBeNull()
    expect(localStorage.getItem("swap-guide-seen")).toBeNull()
    await click('[href="/articles/ntu-swap-index"]')
    expect(track).not.toHaveBeenCalled()
    await click("Got it")
    expect(track.mock.calls).toEqual([
      ["index_swap_guide_finished", { read_article: true }]
    ])
    expect(localStorage.getItem("swap-guide-seen")).toBe("1")
    expect(find("[role=dialog]")).toBeNull()
    await unmount()
    await swapPage("")
    expect(find("[role=dialog]")).toBeNull()
  })

  it("opens a shared swap from the other side, without the guide on top", async () => {
    localStorage.removeItem("swap-guide-seen")
    routes["GET /api/swaps/me"] = () => reply(SIGNED_OUT)
    const { find, settle } = await swapPage("?offer=SC2001:10001&for=10002")
    await until(async () => {
      await settle()
      expect(find("[role=dialog]")).not.toBeNull()
    })
    expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1)
    const text = find("[role=dialog]").textContent
    expect(text).toContain("10001")
    expect(text).not.toContain("How Index Marketplace works")
    expect(location.search).toBe("")
  })

  it("opens the guide from How it works", async () => {
    routes["GET /api/swaps/me"] = () => reply(SIGNED_OUT)
    const { click, find, settle } = await swapPage("")
    expect(find("[role=dialog]")).toBeNull()
    await click('[aria-label="How it works"]')
    await until(async () => {
      await settle()
      expect(find("[role=dialog]").textContent).toContain(
        "How Index Marketplace works"
      )
    })
    await click("Got it")
    expect(find("[role=dialog]")).toBeNull()
    expect(document.activeElement).toBe(find('[aria-label="How it works"]'))
    expect(track).not.toHaveBeenCalled()
  })

  it("opens a linked swap on Browse and clears the link after", async () => {
    routes["GET /api/swaps/me"] = () => reply(signedIn())
    const { click, find, settle } = await swapPage("?want=SC2002:10235")
    await until(async () => {
      await settle()
      expect(find("[role=dialog] form").textContent).toContain("Order (1)")
    })
    await click("Cancel")
    expect(window.location.search).toBe("")
    expect(track.mock.calls).toEqual([
      ["index_swap_form_opened", { source: "link", module_code: "SC2002" }]
    ])
    // What was filled in is still there.
    await click("New swap request")
    await click("Order (1)")
    expect(find("[role=dialog] form").textContent).toContain("10235")
    // And back to where more can be ticked.
    await click("[aria-pressed=true]")
    expect(text()).toContain("What would you take instead?")
  })

  it("copies the share link of a request, counted once", async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    routes["GET /api/swaps/me"] = () => reply(signedIn({ requests: [request] }))
    const { click, find } = await mySwaps()
    await click('[aria-label="Copy link to share"]')
    await click('[aria-label="Copy link to share"]')
    expect(find("[role=dialog]")).toBeNull()
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(writeText).toHaveBeenCalledWith(
      `${BASE_URL}/index-marketplace/SC2002/10234/10235`
    )
    expect(
      track.mock.calls.filter(([name]) => name === "index_swap_shared")
    ).toEqual([["index_swap_shared", { module_code: "SC2002" }]])
  })

  it("shows someone back from a vacancy email what is going on", async () => {
    const wants = [
      {
        ...request.wants[0],
        vacancyEmailedAt: Date.parse("2027-01-12T15:10:00+08:00")
      }
    ]
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [{ ...request, wants }] }))
    const { click } = await mySwaps()
    expect(text()).toContain("when an index you want gets a vacancy")
    expect(text()).toContain(
      "We emailed you about a vacancy in 10235 on 12 Jan"
    )
    await click('[aria-label="Cancel request"]')
    expect(text()).toContain("stop emailing you about vacancies")
  })

  it("shows each index's own classes, not the shared lecture", async () => {
    const lecture = {
      type: "LEC",
      group: "L1",
      day: 1,
      time: "0830-0930",
      venue: "LT1A"
    }
    const lab = { type: "LAB", day: 2, time: "1030-1220" }
    routes["GET /api/swaps/me"] = () => reply(signedIn())
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({
        SC2002: {
          "10234": [lecture, { ...lab, group: "A1" }],
          "10235": [lecture, { ...lab, day: 3, group: "A2" }]
        }
      })
    await newRequest({
      have: request.have,
      wants: request.wants
    })

    expect(text()).toContain("LABTue1030-1220")
    expect(text()).toContain("LABWed1030-1220")
    expect(text()).not.toContain("0830-0930")
  })

  describe("picking times", () => {
    const at = (day: number, time: string) => [
      { type: "TUT", day, time, group: "", venue: "", remarks: "" }
    ]
    const have = { code: "SC2002", index: "10234" }
    const any = (choice: number, ...indexes: string[]) =>
      indexes.map((index) => ({ code: "SC2002", index, choice, any: true }))
    const thursday = ["10235", "10236", "10237"]
    const pickTimes = async (
      wants: Prefill["wants"] = [],
      held: Prefill["have"] = have,
      labs: Record<string, ReturnType<typeof at>> = {}
    ) => {
      routes["GET /api/swaps/me"] = () => reply(signedIn())
      routes["GET /data/api/indexes/2026_2.json"] = () =>
        reply({
          SC2002: {
            "10234": at(2, "0830-0920"),
            "10235": at(4, "1230-1420"),
            "10236": at(4, "1230-1420"),
            "10237": at(4, "1230-1420"),
            "10238": at(5, "1030-1220"),
            "10239": at(2, "0830-0920"),
            "10240": at(2, "0830-0920"),
            ...labs
          }
        })
      routes["POST /api/swaps/requests"] = () => reply(signedIn())
      const tools = await newRequest({ code: "SC2002", have: held, wants })
      const boxes = () =>
        [...document.querySelectorAll<HTMLElement>("li [role=checkbox]")].map(
          (box) => box.getAttribute("aria-label")
        )
      const tick = (label: string) =>
        tools.click(`[role=checkbox][aria-label="${label}"]`)
      const show = async (tab: string) => {
        const trigger = [...document.querySelectorAll("[role=tab]")].find(
          (t) => t.textContent === tab
        )!
        await tools.React.act(async () => {
          trigger.dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, button: 0 })
          )
        })
        await tools.settle()
      }
      const posts = async () => {
        await tools.click("Post request")
        return (sent("POST /api/swaps/requests")[0].body as { wants: unknown })
          .wants
      }
      return { ...tools, boxes, tick, show, posts }
    }

    it("waits for the index they have, with its buttons in place", async () => {
      const { boxes } = await pickTimes([], null)
      const off = [
        ...document.querySelectorAll<HTMLButtonElement>("form button:disabled")
      ].map((b) => b.textContent)
      expect(off).toEqual(
        "By time,By index,Class,All,M,T,W,T,F,Order".split(",")
      )
      expect(boxes()).toEqual([])
      expect(text()).toContain("Choose the index you have to see the others.")
    })

    it("turns off the days without a class", async () => {
      await pickTimes()
      const off = [
        ...document.querySelectorAll<HTMLButtonElement>("form button:disabled")
      ].map((b) => b.textContent)
      // With tutorials only, there is no class to choose either.
      expect(off).toEqual(["Class", "M", "W"])
    })

    it("picks in a drawer on phones, with the order in the form", async () => {
      const phone = vi.spyOn(window, "matchMedia").mockImplementation(
        (query) =>
          Object.assign(new EventTarget(), {
            matches: query.includes("max-width")
          }) as MediaQueryList
      )
      onTestFinished(() => phone.mockRestore())
      const { boxes, click, find, tick } = await pickTimes()
      expect(boxes()).toEqual([])
      const post = () => find<HTMLButtonElement>("form [type=submit]").disabled
      expect(post()).toBe(true)
      await click("Choose indexes")
      await tick(boxes()[0]!)
      await click("Done (1)")
      expect(find("form ol").children).toHaveLength(1)
      expect(find("form").textContent).toContain("Change indexes")
      expect(post()).toBe(false)
    })

    it("tells a lab on a day from a tutorial on it", async () => {
      const lab = (day: number) => ({ ...at(day, "1430-1620")[0], type: "LAB" })
      const { boxes, click, React, settle } = await pickTimes([], have, {
        "10241": [...at(4, "0930-1020"), lab(1)],
        "10242": [...at(1, "0930-1020"), lab(4)]
      })
      Element.prototype.scrollIntoView ??= () => {}
      const enter = async (selector: string, label = "") => {
        const target = [
          ...document.querySelectorAll<HTMLElement>(selector)
        ].find((e) => e.textContent!.includes(label))!
        await React.act(async () => {
          target.focus()
          target.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
          )
        })
        await settle()
      }
      await click("[aria-label=Thu]")
      expect(boxes()).toHaveLength(3)
      await enter("[aria-label=Class]")
      await enter("[role=option]", "Lab")
      expect(boxes()).toEqual([
        expect.stringMatching(/Mon 0930-1020.*Thu 1430-1620/)
      ])
    })

    it("says when a time needs more room than is left", async () => {
      const many = (from: number, day: number) =>
        Object.fromEntries(
          Array.from({ length: 30 }, (_, i) => [
            String(from + i),
            at(day, "1630-1720")
          ])
        )
      const { boxes, tick } = await pickTimes([], have, {
        ...many(20100, 1),
        ...many(20200, 3)
      })
      await tick(boxes().find((label) => label!.startsWith("Mon"))!)
      expect(text()).toContain(
        "This request has room for 20 more. For a bigger time, pick by index."
      )
    })

    it("ticks a whole time, with the time they have last", async () => {
      const { boxes, click, tick, posts } = await pickTimes()
      expect(boxes()).toEqual([
        "Thu 1230-1420, 3 indexes",
        "Fri 1030-1220, 1 index",
        "Tue 0830-0920, 2 indexes"
      ])
      expect(text()).toContain("Same time as yours")
      await tick("Thu 1230-1420, 3 indexes")
      await click("Order (1)")
      expect(text()).toContain("3 indexes")
      expect(
        document.querySelector('[aria-label="Remove Any Thu 1230-1420"]')
      ).not.toBeNull()
      expect(await posts()).toEqual(any(1, ...thursday))
    })

    it("mixes times and single indexes in one order", async () => {
      const { click, tick, show, posts } = await pickTimes()
      await tick("Thu 1230-1420, 3 indexes")
      await show("By index")
      await tick("10238, Fri 1030-1220")
      await click("Order (2)")
      await click('[aria-label="Move 10238 up"]')
      expect(await posts()).toEqual([
        { code: "SC2002", index: "10238", choice: 1, any: false },
        ...any(2, ...thursday)
      ])
    })

    it("keeps the others when one index of a time is unticked", async () => {
      const { click, tick, show, posts } = await pickTimes(any(1, ...thursday))
      await show("By index")
      await tick("10235, Thu 1230-1420")
      await click("Order (1)")
      expect(text()).toContain("10236 or 10237")
      expect(await posts()).toEqual(
        any(1, "10236", "10237").map((want) => ({ ...want, any: false }))
      )
    })

    it("adds the rest of a time after one index of it", async () => {
      const { tick, show, posts } = await pickTimes()
      await show("By index")
      await tick("10236, Thu 1230-1420")
      await show("By time")
      expect(text()).toContain("You picked 10236. Tick to add the rest.")
      await tick("Thu 1230-1420, 3 indexes")
      expect(await posts()).toEqual([
        { code: "SC2002", index: "10236", choice: 1, any: false },
        ...any(2, "10235", "10237")
      ])
    })
  })

  it("leaves out modules with only one index", async () => {
    routes["GET /api/swaps/me"] = () => reply(signedIn())
    routes["GET /data/api/modules.json"] = () =>
      reply({
        modules: [
          { code: "SC2002", title: "Programming", isCurrentSemester: true },
          { code: "SC1001", title: "Single", isCurrentSemester: true }
        ]
      })
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({
        SC2002: { "10234": [], "10235": [] },
        SC1001: { "1": [] }
      })
    const { click, type, settle } = await newRequest()
    await click('button[aria-label="Module"]')
    const popover = () => document.querySelector("[data-slot=popover-content]")
    await type("[data-slot=command-input]", "SC")
    await until(async () => {
      await settle()
      expect(popover()?.textContent).toContain("SC2002")
    })
    expect(popover()?.textContent).not.toContain("SC1001")

    await type("[data-slot=command-input]", "SC1001")
    await until(async () => {
      await settle()
      expect(popover()?.textContent).toContain(
        "No modules found. Modules with only one index can't be swapped."
      )
    })
  })

  it("edits a waiting request with replace and no confirm", async () => {
    const mine = requestFor("10234", ["10235", "10236"])
    routes["GET /api/swaps/me"] = () => reply(signedIn({ requests: [mine] }))
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({
        SC2002: { "10234": [], "10235": [], "10236": [] }
      })
    routes["POST /api/swaps/requests"] = () =>
      reply(signedIn({ requests: [mine] }))
    const have = { code: "SC2002", index: "10234" }
    const wants = [
      { code: "SC2002", index: "10235" },
      { code: "SC2002", index: "10236" }
    ]
    const { click } = await newRequest({ have, wants, edit: "r1" })
    expect(text()).toContain("Edit request")
    expect(document.querySelector('button[aria-label="Module"]')).toBeNull()

    await click("Order (2)")
    await click('[aria-label="Move 10236 up"]')
    await click("Save changes")
    expect(sent("POST /api/swaps/requests")[0].body).toEqual({
      have,
      wants: [wants[1], wants[0]],
      replace: "r1"
    })
    expect(text()).toContain("Request updated")
    expect(track).toHaveBeenCalledWith("index_swap_request_posted", {
      module_code: "SC2002",
      want_count: 2,
      replaced: true
    })
  })

  it("asks for a change before saving an edit", async () => {
    const mine = requestFor("10234", ["10235"])
    routes["GET /api/swaps/me"] = () => reply(signedIn({ requests: [mine] }))
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({ SC2002: { "10234": [], "10235": [] } })
    const have = { code: "SC2002", index: "10234" }
    const wants = [{ code: "SC2002", index: "10235" }]
    const { click } = await newRequest({ have, wants, edit: "r1" })

    await click("Save changes")
    expect(sent("POST /api/swaps/requests")).toHaveLength(0)
    expect(text()).toContain("Nothing has changed yet.")
  })

  it("warns when a wanted index clashes with the plan", async () => {
    routes["GET /api/swaps/me"] = () => reply(signedIn())
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({
        SC2002: {
          "10234": [],
          "10235": [
            {
              key: "10235",
              type: "LAB",
              group: "A1",
              day: 1,
              time: "0830-0930",
              venue: "LAB1",
              remarks: "",
              duration: 2
            }
          ]
        },
        MH1810: {
          "1": [
            {
              key: "1",
              type: "LEC",
              group: "L1",
              day: 1,
              time: "0900-1000",
              venue: "LT1",
              remarks: "",
              duration: 2
            }
          ]
        }
      })
    const tools = await load()
    const { useBoundState } = await import("@/state/bound.state")
    useBoundState.setState({
      timetables: [{ MH1810: "1" }],
      timetableIndex: 0,
      planSemesters: []
    })
    const { default: RequestDialog } =
      await import("@/components/swap/request-dialog")
    await tools.render(
      <RequestDialog
        open
        prefill={{
          have: { code: "SC2002", index: "10234" },
          wants: [
            { code: "SC2002", index: "10235" },
            // No longer offered.
            { code: "SC2002", index: "99999" }
          ]
        }}
        board={BOARD}
        boardFailed={false}
        onMine={() => {}}
        onClose={onClose}
      />
    )
    expect(text()).toContain("Clashes with MH1810")
    await tools.click("Order (2)")
    expect(text()).toContain("99999")
  })

  it("shows no contact before both accept", async () => {
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ matches: [match(null)] }))
    await mySwaps()
    expect(text()).toContain("Answer by")
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull()
  })

  it.each([
    {
      name: "their email",
      contact: SAM,
      telegram: null,
      href: "mailto:them@e.ntu.edu.sg",
      warns: false
    },
    {
      name: "their email, warning a hidden student that it shows theirs",
      contact: SAM,
      telegram: "me_ntu",
      href: "mailto:them@e.ntu.edu.sg",
      warns: true
    },
    {
      name: "only Telegram, when that is the contact",
      contact: { ...SAM, email: null, telegram: "sam_ntu" },
      telegram: null,
      href: "https://t.me/sam_ntu",
      warns: false
    }
  ])("links to $name", async ({ contact, telegram, href, warns }) => {
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ telegram, matches: [match(contact)] }))
    const { click } = await mySwaps()
    expect(text()).toContain("Sam")
    const links = document.querySelectorAll(
      'a[href^="mailto:"], a[href^="https://t.me/"]'
    )
    expect(links).toHaveLength(1)
    const link = decodeURIComponent(links[0].getAttribute("href")!)
    expect(link).toContain(href)
    expect(link).toContain("I have SC2002 10234 and you have 10235.")
    expect(text().includes("Emailing them shows it to them")).toBe(warns)
    links[0].addEventListener("click", (event) => event.preventDefault())
    await click('a[href^="mailto:"], a[href^="https://t.me/"]')
    await click('a[href^="mailto:"], a[href^="https://t.me/"]')
    expect(track.mock.calls).toEqual([
      [
        "index_swap_contact_used",
        { method: contact.telegram ? "telegram" : "email" }
      ]
    ])
  })
})

describe("Outcomes", () => {
  const request = requestFor("10234", ["10235"], "matched")
  const asked = { ...match(SAM), asking: true }

  it("holds Swap done back until add/drop starts, and says when", async () => {
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ matches: [match(SAM)] }))
    routes["GET /api/swaps/board"] = () =>
      reply({
        ...BOARD,
        phase: "early",
        addDropAt: Date.parse("2027-01-11T00:00:00+08:00")
      })
    await mySwaps()
    const done = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Swap done"
    )!
    expect(done.disabled).toBe(true)
    expect(text()).toContain("Swap from 11 Jan")
    expect(text()).not.toContain("left")
  })

  it("asks what went wrong, then confirms before closing the match", async () => {
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ matches: [match(SAM)] }))
    const { click } = await mySwaps()
    await click("Something went wrong")
    expect(document.body.textContent).toContain("Abuse or harassment")
    await click("They never replied")
    expect(document.body.textContent).toContain("Did they never reply?")
    expect(calls.some(({ key }) => key.startsWith("POST"))).toBe(false)
  })

  it("shows only the question until it is answered", async () => {
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [request], matches: [asked] }))
    routes["POST /api/swaps/matches/m1"] = () => reply(signedIn())
    const { click } = await mySwaps()
    expect(text()).toContain("Answer this to get back to your swaps.")
    expect(text()).toContain("Settings")
    expect(text()).toContain("them@e.ntu.edu.sg")
    expect(text()).not.toContain("My requests")

    await click("Still arranging")
    expect(sent("POST /api/swaps/matches/m1")[0].body).toEqual({
      action: "waiting"
    })
    expect(text()).not.toContain("Did you swap?")
    expect(text()).toContain("My requests")
    expect(track.mock.calls).toEqual([
      ["index_swap_match_answered", { action: "waiting", source: "page" }]
    ])
  })

  it("asks about a waiting match when I start a new request", async () => {
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [request], matches: [match(null)] }))
    routes["POST /api/swaps/matches/m1"] = () =>
      reply(signedIn({ requests: [request] }))
    const { click, find } = await newRequest()
    const dialog = find("[role=dialog]")
    expect(dialog.textContent).toContain(
      "then you can fill in your new request"
    )
    expect(find("form")).toBeNull()
    await click(dialog.querySelectorAll("button")[1])
    expect(calls.at(-1)!.body).toEqual({ action: "accept" })
    expect(find("form").textContent).toContain("Post request")
  })

  it("answers a waiting match, then reopens the paused request", async () => {
    const stale = { ...request, status: "stale" }
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [stale], matches: [match(null)] }))
    routes["POST /api/swaps/matches/m1"] = () =>
      reply(signedIn({ requests: [stale] }))
    routes["POST /api/swaps/requests/r1"] = () =>
      reply(signedIn({ requests: [request] }))
    const { click, find } = await mySwaps()
    await click("Reopen")
    await click(find("[role=dialog]").querySelectorAll("button")[1])
    expect(calls.slice(-2).map(({ body }) => body)).toEqual([
      { action: "accept" },
      { action: "reopen" }
    ])
  })

  it("offers the better choices once a swap is done, in one tap", async () => {
    const done = {
      ...match(null),
      status: "completed",
      closedAt: Date.now() - 1000
    }
    const from = requestFor(
      "10234",
      ["10240", "10241", "10235", "10242"],
      "done"
    )
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [from], matches: [done] }))
    routes["POST /api/swaps/requests"] = () =>
      reply(signedIn({ requests: [request, from], matches: [done] }))
    const { click } = await mySwaps()
    expect(text()).toContain(
      "You now have SC2002 10235. Still want 10240 or 10241?"
    )
    await click("Keep looking")
    expect(calls.at(-1)!.body).toEqual({
      have: { code: "SC2002", index: "10235" },
      wants: [
        { code: "SC2002", index: "10240" },
        { code: "SC2002", index: "10241" }
      ]
    })
    expect(text()).not.toContain("Still want")
    expect(events()).toEqual(["index_swap_request_posted"])
  })

  it("reopens a request from a closed row", async () => {
    const closed = {
      ...match(null),
      status: "completed",
      closedAt: Date.now(),
      assumed: true,
      canUndo: true
    }
    routes["GET /api/swaps/me"] = () =>
      reply(
        signedIn({
          requests: [{ ...request, status: "done" }],
          matches: [closed]
        })
      )
    routes["POST /api/swaps/matches/m1"] = () => reply(signedIn())
    const { click } = await mySwaps()
    expect(text()).toContain("probably swapped")

    await click("It did not happen")
    expect(sent("POST /api/swaps/matches/m1")).toHaveLength(0)
    await click("Reopen request")
    expect(sent("POST /api/swaps/matches/m1")[0].body).toEqual({
      action: "undo"
    })
  })

  it("turns paused auto accept back on", async () => {
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ autoAccept: true, autoAcceptPaused: true }))
    routes["POST /api/swaps/me"] = () => reply(signedIn({ autoAccept: true }))
    const { click } = await mySwaps()
    expect(text()).toContain("did nothing here for a day")
    await click("Turn back on")
    expect(sent("POST /api/swaps/me")[0].body).toEqual({
      name: null,
      autoAccept: true,
      consent: true
    })
    expect(text()).not.toContain("done nothing here")
  })

  it("opens an edit dialog with the request filled in", async () => {
    const openRequest = requestFor("10234", ["10235"])
    localStorage.setItem("swap-signed-in", "1")
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [openRequest] }))
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({ SC2002: { "10234": [], "10235": [] } })
    const { click, find, settle } = await swapPage("?tab=mine")
    await until(async () => {
      await settle()
      expect(find('[aria-label="Edit request"]')).not.toBeNull()
    })
    await click('[aria-label="Edit request"]')
    await until(async () => {
      await settle()
      expect(find("[role=dialog] form")).not.toBeNull()
    })
    expect(find('[aria-label="Index you have: 10234"]')).not.toBeNull()
    expect(find("[role=dialog] form").textContent).toContain("10235")

    // A plain new request starts empty again.
    await click(
      [...find("[role=dialog]").querySelectorAll("button")].find(
        (b) => b.textContent === "Cancel"
      )!
    )
    await click("New swap request")
    await until(async () => {
      await settle()
      expect(find("[role=dialog] form")).not.toBeNull()
    })
    expect(find("[role=dialog] form").textContent).not.toContain("10235")
    expect(find('[aria-label="Index you have: 10234"]')).toBeNull()
  })

  it("updates my timetable from a completed match, then drops the shortcut", async () => {
    const done = {
      ...match(null),
      status: "completed",
      closedAt: Date.now()
    }
    routes["GET /api/swaps/me"] = () => reply(signedIn({ matches: [done] }))
    const tools = await load()
    const { useBoundState } = await import("@/state/bound.state")
    useBoundState.setState({
      timetables: [{ SC2002: "10234" }],
      timetableIndex: 0,
      planSemesters: []
    })
    const { default: MySwaps } = await import("@/components/swap/my-swaps")
    await tools.render(
      <MySwaps board={BOARD} boardFailed={false} requesting={false} />
    )
    const { toast } = await import("@/lib/toast")
    await tools.click("Update my timetable")
    expect(useBoundState.getState().timetables[0].SC2002).toBe("10235")
    expect(toast.success).toHaveBeenCalledWith(
      "Your timetable now has SC2002 10235"
    )
    expect(text()).not.toContain("Update my timetable")
  })

  it("offers the timetable update as soon as a swap is done", async () => {
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ matches: [match(SAM)] }))
    routes["POST /api/swaps/matches/m1"] = () => reply(signedIn())
    const tools = await load()
    const { useBoundState } = await import("@/state/bound.state")
    useBoundState.setState({
      timetables: [{ SC2002: "10234" }],
      timetableIndex: 0,
      planSemesters: []
    })
    const { default: MySwaps } = await import("@/components/swap/my-swaps")
    await tools.render(
      <MySwaps board={BOARD} boardFailed={false} requesting={false} />
    )
    const { toast } = await import("@/lib/toast")
    await tools.click("Swap done")
    await tools.click(
      [...document.querySelectorAll("button")].findLast(
        (b) => b.textContent === "Swap done"
      )!
    )
    const [message, options] = vi.mocked(toast.success).mock.calls.at(-1)!
    expect(message).toBe("Swap marked as done")
    ;(options!.action as unknown as { onClick: () => void }).onClick()
    expect(useBoundState.getState().timetables[0].SC2002).toBe("10235")
  })

  it("does not offer the timetable shortcut for another semester", async () => {
    const done = {
      ...match(null),
      status: "completed",
      closedAt: Date.now()
    }
    routes["GET /api/swaps/me"] = () => reply(signedIn({ matches: [done] }))
    const tools = await load()
    const { useBoundState } = await import("@/state/bound.state")
    useBoundState.setState({
      timetables: [{ SC2002: "10234" }],
      timetableIndex: 0,
      planSemesters: ["2020;1"]
    })
    const { default: MySwaps } = await import("@/components/swap/my-swaps")
    await tools.render(
      <MySwaps board={BOARD} boardFailed={false} requesting={false} />
    )
    expect(text()).not.toContain("Update my timetable")
  })

  it("counts matches waiting for my answer on the My swaps tab", async () => {
    localStorage.setItem("swap-signed-in", "1")
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ matches: [match(null)] }))
    const { settle } = await swapPage("")
    await until(async () => {
      await settle()
      const tab = [...document.querySelectorAll('[role="tab"]')].find((el) =>
        el.textContent?.startsWith("My swaps")
      )
      expect(tab?.textContent).toContain("1 waiting for your answer")
    })
  })
})

describe("Answer page", () => {
  const info = {
    give: { code: "SC2001", index: "10243" },
    get: { code: "SC2001", index: "10244" },
    status: "accepted",
    assumed: false,
    canUndo: false
  }
  const answerPage = async (link: string | null) => {
    if (link) sessionStorage.setItem("swap-answer", link)
    const tools = await load()
    const { default: Answer } = await import("@/components/swap/answer")
    await tools.render(<Answer />)
    return tools
  }

  it("sends no answer until a button is pressed", async () => {
    routes["POST /api/swaps/answer"] = () => reply(info)
    const { click } = await answerPage("no.m1.a.sig")
    expect(text()).toContain("SC2001 10243 for 10244")
    expect(calls.map((c) => c.body)).toEqual([{ token: "m1.a.sig" }])
    expect(events()).toEqual([])

    await click("We did not swap")
    expect(calls.at(-1)!.body).toEqual({ token: "m1.a.sig", action: "failed" })
    expect(text()).toContain("Both requests are open again.")
    expect(track.mock.calls).toEqual([
      ["index_swap_match_answered", { action: "did_not_swap", source: "email" }]
    ])
  })

  it("says plainly when the match is closed", async () => {
    routes["POST /api/swaps/answer"] = () =>
      reply({ ...info, status: "expired" })
    await answerPage("yes.m1.a.sig")
    expect(text()).toContain("This match is closed.")
    expect(document.querySelector("button")).toBeNull()
  })

  it("says when there is no link", async () => {
    await answerPage(null)
    expect(text()).toContain("This link is not valid.")
    expect(calls).toEqual([])
  })
})

describe("Browse", () => {
  const onForm = vi.fn()
  const onMine = vi.fn()
  const onNew = vi.fn()

  const browse = async (board: SwapBoard = BOARD, modules: unknown[] = []) => {
    routes["GET /data/api/modules.json"] = () => reply({ modules })
    const tools = await load()
    // Loaded on demand, and slow the first time.
    await import("@/components/swap/swap-dialog")
    await import("@/components/swap/indexes-dialog")
    const { default: Browse } = await import("@/components/swap/browse")
    const { useBoundState } = await import("@/state/bound.state")
    useBoundState.setState({
      timetables: [{ SC2002: "10235" }],
      timetableIndex: 0,
      planSemesters: []
    })
    await tools.render(
      <Browse
        board={board}
        failed={false}
        active
        onRetry={async () => {}}
        onForm={onForm}
        onStart={() => {}}
        onMine={onMine}
        onNew={onNew}
      />
    )
    return tools
  }

  const offer = (code: string) => ({
    code,
    index: "10234",
    count: 1,
    updatedAt: 0,
    wants: ["10235", "11", "12", "13", "14", "15", "16", "17", "18", "19"].map(
      (index): [string, string, number] => [code, index, 1]
    )
  })
  const many: SwapBoard = {
    ...BOARD,
    offers: ["SC1001", "SC2002", "SC3003", "SC4004"].map(offer),
    recentlyTaken: []
  }
  const rows = () => document.querySelectorAll("h3 button")

  afterEach(async () => {
    onForm.mockReset()
    onMine.mockReset()
    onNew.mockReset()
    localStorage.removeItem("swap-signed-in")
    const { useBoundState } = await import("@/state/bound.state")
    useBoundState.setState({
      timetables: [{}],
      watchedModules: [],
      swapsFromTimetable: true
    })
  })

  it("invites the first swap request when the board is empty", async () => {
    const { click } = await browse(BOARD)
    expect(text()).toContain("Be the first to post a swap")
    expect(text()).toContain(
      "Post the index you have and the ones you want. We email you when there is a match."
    )
    expect(document.querySelector("input")).toBeNull()
    await click("New swap request")
    expect(onNew).toHaveBeenCalledOnce()
  })

  it("leaves my modules out while there are no swaps", async () => {
    await browse(BOARD, [
      {
        code: "SC2002",
        title: "Programming",
        faculty: "SCSE",
        isCurrentSemester: true
      }
    ])
    expect(text()).toContain("Be the first to post a swap")
    expect(text()).not.toContain("Your modules")
    expect(rows()).toHaveLength(0)
    expect(document.querySelector("input")).toBeNull()
  })

  it("leaves out a one-index module in my timetable", async () => {
    await browse({ ...BOARD, offers: [offer("SC1001")] }, [
      {
        code: "SC2002",
        title: "Programming",
        faculty: "SCSE",
        isCurrentSemester: true,
        oneIndex: true
      }
    ])
    expect(rows()).toHaveLength(1)
    expect(text()).not.toContain("SC2002")
    expect(text()).not.toContain("Swaps for you")
    expect(
      document.querySelector('[aria-label="Timetable modules"]')
    ).toBeNull()
  })

  it("names a module's last swap", async () => {
    const { click } = await browse({ ...BOARD, offers: [offer("SC2002")] })
    await click(rows()[0])
    const row = document.querySelector("[data-taken]")!
    expect(row.textContent).toBe("Last swap: 10234 for 10235, 5 min ago")
  })

  it("lists my module first and offers my index from its row", async () => {
    routes["GET /api/swaps/me"] = () => reply(SIGNED_OUT)
    routes["POST /api/swaps/auth/code"] = () => reply({ challengeId: "c1" })
    routes["POST /api/swaps/auth/verify"] = () =>
      reply(signedIn({ onboarded: false }))
    routes["POST /api/swaps/me"] = () => reply(signedIn())
    const { click, type, settle } = await browse(many)
    expect(rows()).toHaveLength(4)
    expect(rows()[0].textContent).toContain("SC2002")
    expect(rows()[0].textContent).toContain("Someone wants your 10235")
    expect(document.querySelector("li")).toBeNull()

    await click(rows()[0])
    expect(text()).not.toContain("1819")
    await click("+2 more")
    expect(text()).toContain("1819")

    await click("Swap")
    expect(text()).toContain("You give 10235")
    // Someone new signs in and sets up here, then is back at this swap.
    await click("Sign in to post")
    await type("[autocomplete=email]", "me@e.ntu.edu.sg")
    await click("Email me a code")
    await shows(settle, "Change email")
    await type("[autocomplete=one-time-code]", "111111")
    await shows(settle, "Accept matches for me")
    await click("[role=checkbox]")
    await click("Continue")
    await shows(settle, "Post request")
    expect(text()).toContain("You give 10235")
    expect(onForm).not.toHaveBeenCalled()
  })

  it("shows the settings before a first swap to someone set up earlier", async () => {
    routes["GET /api/swaps/me"] = () => reply(SIGNED_OUT)
    routes["POST /api/swaps/auth/code"] = () => reply({ challengeId: "c1" })
    routes["POST /api/swaps/auth/verify"] = () => reply(signedIn())
    const { click, type, settle } = await browse(many)
    await click(rows()[0])
    await click("Swap")
    await click("Sign in to post")
    await type("[autocomplete=email]", "me@e.ntu.edu.sg")
    await click("Email me a code")
    await shows(settle, "Change email")
    await type("[autocomplete=one-time-code]", "111111")
    await shows(settle, "Check your settings")
    expect(text()).toContain("Accept matches for me")
    // They agreed when they set up, and changed nothing now.
    expect(document.querySelector("[role=checkbox]")).toBeNull()
    await click("Continue")
    await shows(settle, "Post request")
    expect(sent("POST /api/swaps/me")).toHaveLength(0)
  })

  it("leaves timetable modules out of my swaps when turned off", async () => {
    const { click } = await browse(many)
    expect(text()).toContain("Swaps for you")
    await click('[aria-label="Timetable modules"]')
    expect(text()).toContain("You aren't watching any modules.")
    expect(text()).toContain("More swaps")
    expect(rows()).toHaveLength(4)

    await click('[aria-label="Watch SC3003"]')
    expect(text()).toContain("Modules you watch.")
    expect(rows()[0].textContent).toContain("SC3003")

    await click('[aria-label="Timetable modules"]')
    expect(rows()[0].textContent).toContain("SC2002")
    expect(rows()[1].textContent).toContain("SC3003")
  })

  it("shows an index's classes beside mine", async () => {
    const lab = { type: "LAB", time: "1030-1220" }
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({
        SC2002: {
          "10234": [{ ...lab, day: 2, group: "A1" }],
          "10235": [{ ...lab, day: 3, group: "A2" }]
        }
      })
    const { click } = await browse(many)
    await click(rows()[0])
    expect(text()).not.toContain("LAB")
    await click(
      document.querySelector('[aria-label="Classes of SC2002 10234"]')!
    )
    const card = document.querySelector("[data-slot=popover-content]")!
    expect(card.textContent).toBe(
      "10234LABTue1030-1220Yours, 10235LABWed1030-1220"
    )
  })

  it("lists every index, and asks for one nobody offers", async () => {
    const lab = {
      type: "LAB",
      time: "1030-1220",
      venue: "HWLAB3",
      remarks: "",
      duration: 4
    }
    routes["GET /data/api/indexes/2026_2.json"] = () =>
      reply({
        SC2002: {
          "10234": [{ ...lab, key: "10234", day: 2, group: "A1" }],
          "10235": [{ ...lab, key: "10235", day: 3, group: "A2" }],
          "10236": [{ ...lab, key: "10236", day: 4, group: "A3" }]
        }
      })
    const { click } = await browse(many)
    await click(rows()[0])
    await click("See all indexes")
    await until(() =>
      expect(document.querySelectorAll("[role=dialog] tbody tr")).toHaveLength(
        3
      )
    )
    const cells = [...document.querySelectorAll("[role=dialog] tbody tr")]
    expect(cells[1].textContent).toContain("Yours")
    expect(cells[1].textContent).not.toContain("Swap")

    const pick = async (view: string) => {
      const tab = [...document.querySelectorAll("[role=tab]")].find(
        (el) => el.textContent === view
      )!
      const { act } = await import("react")
      await act(async () => {
        tab.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, button: 0 })
        )
      })
    }
    await pick("Timetable")
    expect(localStorage.getItem("mods-index-view")).toBe("timetable")
    expect(
      document.querySelector("[aria-label=Timetable] table")
    ).not.toBeNull()
    await pick("Table")

    await click('[aria-label="Swap for SC2002 10236"]')
    expect(onForm).toHaveBeenCalledWith(
      { code: "SC2002", index: "10235" },
      { code: "SC2002", index: "10236" }
    )
    expect(document.querySelector("[role=dialog]")).toBeNull()
  })

  it("posts a swap and says what happens next, without leaving", async () => {
    localStorage.setItem("swap-signed-in", "1")
    routes["GET /api/swaps/me"] = () => reply(signedIn())
    routes["POST /api/swaps/requests"] = () =>
      reply(signedIn({ requests: [requestFor("10235", ["10234"])] }))
    const { click } = await browse(many)
    await click(rows()[0])
    await click("Swap")
    await click("Post request")
    expect(calls.at(-1)).toEqual({
      key: "POST /api/swaps/requests",
      body: {
        have: { code: "SC2002", index: "10235" },
        wants: [{ code: "SC2002", index: "10234" }]
      }
    })
    expect(text()).toContain("Request posted")
    expect(text()).toContain("We email me@e.ntu.edu.sg when we find a match")
    expect(onForm).not.toHaveBeenCalled()

    // One start and one post, however many steps were between.
    expect(track.mock.calls).toEqual([
      ["index_swap_form_opened", { source: "swap", module_code: "SC2002" }],
      [
        "index_swap_request_posted",
        { module_code: "SC2002", want_count: 1, replaced: false }
      ]
    ])

    await click("Done")
    expect(text()).not.toContain("Request posted")
    expect(text()).toContain("You want this")
    await click("My swaps")
    expect(onMine).toHaveBeenCalledOnce()
  })

  it("marks my own offer as mine, so I cannot swap with myself", async () => {
    localStorage.setItem("swap-signed-in", "1")
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [requestFor("10234", ["10235"])] }))
    const { click } = await browse({ ...BOARD, offers: [offer("SC2002")] })
    await click(rows()[0])
    expect(
      document.querySelector('[aria-label="Swap for SC2002 10234"]')
    ).toBeNull()
    expect(text()).toContain("You have")
    expect(text()).toContain("Your post")
    await click("My swaps")
    expect(onMine).toHaveBeenCalledWith("SC2002")
  })

  it("knows my request before the board shows it", async () => {
    localStorage.setItem("swap-signed-in", "1")
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [requestFor("10235", ["10234"])] }))
    const { click } = await browse(BOARD, [
      { code: "SC2002", title: "Programming", isCurrentSemester: true }
    ])
    expect(rows()[0].textContent).toContain("You posted")
    await click(rows()[0])
    expect(text()).toContain("You posted a request for SC2002 10235.")
    expect(text()).not.toContain("Nobody has posted")
    await click("My swaps")
    expect(onMine).toHaveBeenCalledWith("SC2002")
  })

  it("adds the index to a request I already have", async () => {
    localStorage.setItem("swap-signed-in", "1")
    const mine = requestFor("10235", ["11"])
    routes["GET /api/swaps/me"] = () => reply(signedIn({ requests: [mine] }))
    routes["POST /api/swaps/requests/r1"] = () =>
      reply(signedIn({ requests: [mine] }))
    const { click } = await browse(many)
    await click(rows()[0])
    await click("Swap")
    expect(text()).toContain(
      "You already have a request for SC2002, wanting 11."
    )
    await click("Add to my request")
    expect(calls.at(-1)!.body).toEqual({
      action: "add",
      wants: [{ code: "SC2002", index: "10234" }]
    })
    expect(text()).toContain("Added to your request")
  })

  it("asks which index I have when my request says another", async () => {
    localStorage.setItem("swap-signed-in", "1")
    const mine = requestFor("12", ["11"])
    routes["GET /api/swaps/me"] = () => reply(signedIn({ requests: [mine] }))
    routes["POST /api/swaps/requests"] = () => reply(signedIn())
    const { click } = await browse(many)
    await click(rows()[0])
    await click("Swap")
    expect(text()).toContain("says you have 12")
    expect(text()).not.toContain("Add to my request")
    await click("I have 12")
    expect(text()).toContain("Add to my request")
  })

  it("replaces the request when I hold a new index", async () => {
    localStorage.setItem("swap-signed-in", "1")
    const mine = requestFor("12", ["11"])
    routes["GET /api/swaps/me"] = () => reply(signedIn({ requests: [mine] }))
    routes["POST /api/swaps/requests"] = () => reply(signedIn())
    const { click } = await browse(many)
    await click(rows()[0])
    await click("Swap")
    await click("I have 10235")
    expect(text()).toContain("This replaces your request")
    await click("Replace my request")
    expect(calls.at(-1)!.body).toEqual({
      have: { code: "SC2002", index: "10235" },
      wants: [
        { code: "SC2002", index: "11" },
        { code: "SC2002", index: "10234" }
      ],
      replace: "r1"
    })
    expect(events().filter((e) => e.startsWith("index_swap_request"))).toEqual([
      "index_swap_request_posted"
    ])
  })

  it("asks for an answer to a waiting match, then goes on to the swap", async () => {
    localStorage.setItem("swap-signed-in", "1")
    const waiting = { ...match(null), theyAccepted: true }
    routes["GET /api/swaps/me"] = () => reply(signedIn({ matches: [waiting] }))
    routes["POST /api/swaps/matches/m1"] = () =>
      reply(
        signedIn({
          matches: [{ ...waiting, status: "declined", closedAt: Date.now() }]
        })
      )
    const { click } = await browse(many)
    await click(rows()[0])
    await click("Swap")
    expect(text()).toContain("You already have a match")
    expect(text()).not.toContain("Post request")
    await click("Decline")
    expect(calls).toContainEqual({
      key: "POST /api/swaps/matches/m1",
      body: { action: "decline" }
    })
    expect(text()).toContain("Swap for SC2002 10234")
    expect(text()).toContain("Post request")
  })

  it("keeps the swap I picked when I accept a match for the same module", async () => {
    localStorage.setItem("swap-signed-in", "1")
    const ref = (index: string) => ({ code: "SC2002", index })
    const waiting = { ...match(null), give: ref("10235"), get: ref("11") }
    const mine = requestFor("10235", ["11"], "matched")
    const accepted = signedIn({
      requests: [mine],
      matches: [{ ...waiting, iAccepted: true }]
    })
    routes["GET /api/swaps/me"] = () =>
      reply(signedIn({ requests: [mine], matches: [waiting] }))
    routes["POST /api/swaps/matches/m1"] = () => reply(accepted)
    routes["POST /api/swaps/requests/r1"] = () => reply(accepted)
    const { click } = await browse(many)
    await click(rows()[0])
    await click("Swap")
    expect(text()).toContain("we bring you back to your swap for SC2002 10234")
    await click("Accept")
    expect(text()).toContain("Swap for SC2002 10234")
    expect(text()).toContain("as your next choice")
    await click("Add to my request")
    expect(calls.at(-1)).toEqual({
      key: "POST /api/swaps/requests/r1",
      body: { action: "add", wants: [ref("10234")] }
    })
    expect(text()).toContain("Finish your current match first")
  })

  it("filters from the URL and clears it all", async () => {
    window.history.replaceState(null, "", "/?tab=browse&level=3")
    const { click, type } = await browse(many)
    expect(rows()).toHaveLength(1)
    expect(document.querySelector("li")).toBeNull()

    await type("input", "nothing")
    await click("Show all swaps")
    expect(rows()).toHaveLength(4)
    expect(window.location.search).toBe("?tab=browse")
  })

  it("opens and closes rows only when clicked", async () => {
    const { click, type } = await browse(many)
    const state = () =>
      [...rows()].map((row) => [
        row.textContent!.slice(0, 6),
        row.getAttribute("aria-expanded")
      ])
    await click(rows()[1])
    const before = state()
    expect(before.map(([, open]) => open)).toEqual([
      "false",
      "true",
      "false",
      "false"
    ])

    await type("input", "SC3003")
    expect(state()).toEqual([["SC3003", "false"]])
    await type("input", "")
    expect(state()).toEqual(before)

    // Watching moves a row to my modules, as open or closed as it was.
    await click('[aria-label="Watch SC4004"]')
    expect(state().slice(0, 2)).toEqual([
      ["SC2002", "false"],
      ["SC4004", before.find(([code]) => code === "SC4004")![1]]
    ])
    await until(() =>
      expect(track).toHaveBeenCalledWith("index_swap_watch_toggled", {
        module_code: "SC4004",
        watching: true
      })
    )
    await click('[aria-label="Watch SC4004"]')
    expect(state()).toEqual(before)
  })

  it("offers modules with no swaps yet when searching", async () => {
    const modules = ["SC1001", "SC2002", "SC3003", "SC4004", "SC9009"].map(
      (code) => ({
        code,
        title: code === "SC9009" ? "Quiet Systems" : `Module ${code}`,
        faculty: "SCSE",
        isCurrentSemester: true
      })
    )
    const { click, type } = await browse(many, modules)
    await type("input", "quiet")
    expect(text()).toContain("No swaps yet")
    expect(text()).not.toContain("No swap requests match your search.")
    expect(rows()).toHaveLength(1)
    expect(rows()[0].textContent).toContain("SC9009")

    await click(rows()[0])
    expect(text()).toContain("Nobody has posted a swap for SC9009 yet.")
    expect(text()).toContain("New swap request")
  })
})
