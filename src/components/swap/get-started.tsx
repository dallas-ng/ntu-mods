"use client"

import type { SwapMe } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { cardVariants } from "@/components/ui/card"

import Onboarding from "./onboarding"
import SignIn from "./sign-in"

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
  <div
    className={cn(
      !rest.bare && [cardVariants(), "mx-auto w-full max-w-xl p-5"]
    )}>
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
