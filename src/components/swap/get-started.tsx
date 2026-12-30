"use client"

import { useState } from "react"

import type { SwapMe } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { cardVariants } from "@/components/ui/card"

import Onboarding, { CHECK_TITLE, SET_UP_TITLE } from "./onboarding"
import SignIn, { SIGN_IN_TITLE } from "./sign-in"

/** The title of a dialog holding it, or null while sign-in is not open. */
export const startTitle = (me: SwapMe) =>
  me.signedIn
    ? me.onboarded
      ? CHECK_TITLE
      : SET_UP_TITLE
    : me.signInReady
      ? SIGN_IN_TITLE
      : null

/** Whose settings were checked, for the next dialog to know. */
let checkedBy: string | null = null

/**
 * The student once a dialog can go on to their swap. Someone who signs in for
 * their first swap sees the settings on the way, even if they set up before.
 */
export function useReady(me: SwapMe | null) {
  const [checked, setChecked] = useState(true)
  // Setting up shows the same settings, so it counts as checking them.
  const next =
    me && me.signedIn && (checked || !me.onboarded || checkedBy === me.email)
  if (next !== null && next !== checked) setChecked(next)
  const ready =
    me?.signedIn &&
    me.onboarded &&
    (next || me.requests.length > 0 || me.matches.length > 0)
      ? me
      : null
  const onChecked = () => {
    checkedBy = me?.signedIn ? me.email : null
    setChecked(true)
  }
  return { ready, onChecked }
}

/** What it leads to for someone who picked a swap, "SC2002 10235". */
export const postPurpose = (picked: string) =>
  `Next, you check and post your request for ${picked}. Nothing is posted yet.`

/** The way to a swap for someone new: signing in, then setting up. */
const GetStarted = ({
  me,
  focus,
  onChecked,
  ...rest
}: {
  me: SwapMe
  /** Move focus to setting up, as they have just signed in. */
  focus: boolean
  /** What this leads to, when they came to do one thing. */
  purpose?: string
  /** Without its card and heading, for inside a dialog that has both. */
  bare?: boolean
  /** They have checked the settings of an account that was set up before. */
  onChecked?: () => void
}) => (
  <div className={cn(!rest.bare && [cardVariants(), "p-5"])}>
    {me.signedIn ? (
      <Onboarding me={me} focus={focus} onChecked={onChecked} {...rest} />
    ) : me.signInReady ? (
      <SignIn siteKey={me.turnstileSiteKey} {...rest} />
    ) : (
      <p className="text-sm">
        Sign-in is not open yet. You can still browse swaps.
      </p>
    )}
  </div>
)

export default GetStarted
