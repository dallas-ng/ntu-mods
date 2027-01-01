"use client"

import { track } from "@/lib/analytics"
import { createPolledStore } from "@/lib/polled-store"
import { SWAP_TIMING } from "@/lib/swap/config"
import type {
  IndexRef,
  MatchAction,
  MyRequest,
  OutcomeAction,
  ReportReason,
  SwapAnswer,
  SwapMe
} from "@/lib/swap/types"

/** Set while signed in, so module pages know whether asking is worthwhile. */
const SIGNED_IN_KEY = "swap-signed-in"

export function hasSignedInBefore() {
  try {
    return localStorage.getItem(SIGNED_IN_KEY) === "1"
  } catch {
    return false
  }
}

const remember = (me: SwapMe) => {
  try {
    if (me.signedIn) localStorage.setItem(SIGNED_IN_KEY, "1")
    else localStorage.removeItem(SIGNED_IN_KEY)
  } catch {
    // Module pages then link to the swap page instead.
  }
}

const store = createPolledStore<SwapMe>({
  url: "/api/swaps/me",
  feature: "swap_me_fetch",
  // Only a request that is waiting or matched changes by itself.
  interval: (me) =>
    !me.signedIn
      ? null
      : me.requests.some(({ status }) => /^(open|matched)$/.test(status))
        ? 60_000
        : 10 * 60_000,
  onData: remember
})

/** The signed-in student's state. Every change replies with the whole of it. */
export function useSwapMe(enabled = true) {
  const { data, failed } = store.use(enabled)
  return { me: data, failed, refresh: store.refresh }
}

type Reply<T> = { data: T; error: null } | { data: null; error: string }

const step = <T>(reply: Promise<T>): Promise<T> =>
  Promise.all([
    reply,
    new Promise((r) => setTimeout(r, SWAP_TIMING.signUpStepMs))
  ]).then(([result]) => result)

// Pressing the same button again after a refusal is not another one to count.
const REFUSAL_REPEAT_MS = 60_000
const refusals = new Map<string, number>()

/** Shows which limits and checks students run into. Never the message, or ids. */
function trackRefusal(path: string, body: unknown, status: number) {
  // Signed out in the meantime, which is no refusal.
  if (status === 401) return
  const action = [
    path.startsWith("auth/") || path.startsWith("telegram")
      ? path
      : path.split("/")[0],
    (body as { action?: string } | undefined)?.action
  ]
    .filter(Boolean)
    .join(":")
  const key = `${action} ${status}`
  const now = Date.now()
  if (now - (refusals.get(key) ?? 0) < REFUSAL_REPEAT_MS) return
  refusals.set(key, now)
  track("index_swap_action_refused", { action, status })
}

async function send<T>(
  path: string,
  method: "POST" | "DELETE",
  body?: unknown
): Promise<Reply<T>> {
  try {
    const res = await fetch(`/api/swaps/${path}`, {
      method,
      ...(body !== undefined && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      })
    })
    const json = await res.json().catch(() => null)
    if (res.ok && json) return { data: json as T, error: null }
    trackRefusal(path, body, res.status)
    // The session ended or the item changed under us: show what is true now.
    if ([401, 404, 409].includes(res.status)) void store.refresh()
    return {
      data: null,
      error: json?.error ?? "Something went wrong. Try again later."
    }
  } catch {
    return {
      data: null,
      error: "Could not reach NTUMods. Check your connection and try again."
    }
  }
}

/**
 * Sends a change and keeps the reply. `done` runs only after the server says
 * ok, which is the one place each analytics event is sent. Resolves with the
 * error to show, or null.
 */
async function change(
  path: string,
  method: "POST" | "DELETE",
  body: unknown,
  done?: (me: SwapMe) => void,
  signUp = false
): Promise<string | null> {
  const reply = send<SwapMe>(path, method, body)
  const { data, error } = await (signUp ? step(reply) : reply)
  if (data === null) return error
  store.set(data)
  done?.(data)
  return null
}

export async function requestCode(
  email: string,
  turnstileToken: string | null
) {
  const reply = await step(
    send<{ challengeId: string }>("auth/code", "POST", {
      email,
      turnstileToken
    })
  )
  if (reply.error === null) track("index_swap_code_requested")
  return reply
}

export const verifyCode = (challengeId: string, code: string) =>
  change(
    "auth/verify",
    "POST",
    { challengeId, code },
    (me) =>
      track("index_swap_signed_in", {
        onboarded: me.signedIn && me.onboarded
      }),
    true
  )

export const signOut = () => change("auth/logout", "POST", {})

export function saveProfile(
  profile: { name: string | null; autoAccept: boolean },
  /** What they changed, or that they are setting up. */
  setting: "name" | "auto_accept" | "onboarding"
) {
  const onboarding = setting === "onboarding"
  return change(
    "me",
    "POST",
    { ...profile, consent: true },
    (me) =>
      onboarding
        ? track("index_swap_onboarded", {
            auto_accept: profile.autoAccept,
            telegram: me.signedIn && me.telegram !== null
          })
        : track("index_swap_settings_changed", {
            setting,
            enabled:
              setting === "name" ? profile.name !== null : profile.autoAccept
          }),
    onboarding
  )
}

/** Tells the page behind the Telegram window that it has finished. */
const TELEGRAM_CHANNEL = "swap-telegram"
/** Listens for the last window opened. */
let telegramDone: BroadcastChannel | null = null

/**
 * Opens Telegram's login in a small window, so nothing filled in here is lost.
 * Its last page calls `finishTelegram`. Null once opened, or the error to
 * show.
 */
export async function connectTelegram(): Promise<string | null> {
  // Before the request, or the browser blocks it as not coming from the click.
  const popup = window.open("", "swap-telegram", "popup,width=480,height=640")
  const { data, error } = await send<{ url: string }>("telegram", "POST", {})
  if (data === null) {
    popup?.close()
    return error
  }
  if (!popup) {
    location.assign(data.url)
    return null
  }
  telegramDone?.close()
  const channel = (telegramDone = new BroadcastChannel(TELEGRAM_CHANNEL))
  channel.onmessage = () => {
    channel.close()
    void store.refresh()
  }
  popup.opener = null
  popup.location.href = data.url
  return null
}

export const finishTelegram = (code: string, state: string) =>
  change("telegram/finish", "POST", { code, state }, () => {
    track("index_swap_settings_changed", {
      setting: "telegram",
      enabled: true
    })
    const channel = new BroadcastChannel(TELEGRAM_CHANNEL)
    channel.postMessage("done")
    channel.close()
  })

export const disconnectTelegram = () =>
  change("telegram", "DELETE", undefined, () =>
    track("index_swap_settings_changed", {
      setting: "telegram",
      enabled: false
    })
  )

export function postRequest(
  have: IndexRef,
  wants: IndexRef[],
  /** The waiting request for the module that this one takes the place of. */
  replace?: string
) {
  return change("requests", "POST", { have, wants, replace }, () =>
    track("index_swap_request_posted", {
      module_code: have.code,
      want_count: wants.length,
      replaced: !!replace
    })
  )
}

export const changeRequest = (
  { id, have }: Pick<MyRequest, "id" | "have">,
  action: "cancel" | "reopen"
) =>
  change(`requests/${encodeURIComponent(id)}`, "POST", { action }, () =>
    track("index_swap_request_changed", { action, module_code: have.code })
  )

/** Adds last choices to a request they already have. */
export const addWants = (id: string, wants: IndexRef[]) =>
  change(
    `requests/${encodeURIComponent(id)}`,
    "POST",
    { action: "add", wants },
    () =>
      track("index_swap_request_changed", {
        action: "add",
        module_code: wants[0].code
      })
  )

/** Keeps "failed" in analytics for system errors, not a user-reported non-swap. */
const trackedMatchAction = (action: MatchAction) =>
  action === "failed" ? "did_not_swap" : action

export const answerMatch = (id: string, action: MatchAction) =>
  change(`matches/${encodeURIComponent(id)}`, "POST", { action }, () =>
    track("index_swap_match_answered", {
      action: trackedMatchAction(action),
      source: "page"
    })
  )

/** What an emailed link shows, and with `action`, answers. No sign-in. */
export async function answerByLink(token: string, action?: OutcomeAction) {
  const reply = await send<SwapAnswer>("answer", "POST", { token, action })
  if (action && reply.error === null)
    track("index_swap_match_answered", {
      action: trackedMatchAction(action),
      source: "email"
    })
  return reply
}

export const reportMatch = (id: string, reason: ReportReason) =>
  change(
    `matches/${encodeURIComponent(id)}`,
    "POST",
    { action: "report", reason },
    () =>
      track("index_swap_match_answered", {
        action: "report",
        reason,
        source: "page"
      })
  )
