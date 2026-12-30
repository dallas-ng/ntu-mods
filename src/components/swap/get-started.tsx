"use client"

import type { SwapMe } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { cardVariants } from "@/components/ui/card"

import Onboarding, { SET_UP_TITLE } from "./onboarding"
import SignIn, { SIGN_IN_TITLE } from "./sign-in"

/** The title of a dialog holding it, or null while sign-in is not open. */
export const startTitle = (me: SwapMe) =>
  me.signedIn ? SET_UP_TITLE : me.signInReady ? SIGN_IN_TITLE : null

/** What it leads to for someone who picked a swap, "SC2002 10235". */
export const postPurpose = (picked: string) =>
  `Next, you check and post your request for ${picked}. Nothing is posted yet.`

/** The way to a swap for someone new: signing in, then setting up. */
const GetStarted = ({
  me,
  focus,
  ...rest
}: {
  me: SwapMe
  /** Move focus to setting up, as they have just signed in. */
  focus: boolean
  /** What this leads to, when they came to do one thing. */
  purpose?: string
  /** Without its card and heading, for inside a dialog that has both. */
  bare?: boolean
}) => (
  <div className={cn(!rest.bare && [cardVariants(), "p-5"])}>
    {me.signedIn ? (
      <Onboarding me={me} focus={focus} {...rest} />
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
