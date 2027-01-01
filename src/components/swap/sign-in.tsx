"use client"

import { useEffect, useId, useRef, useState } from "react"

import { requestCode, verifyCode } from "@/hooks/use-swap-me"
import { parseStudentEmail, STUDENT_EMAIL_SUFFIX } from "@/lib/swap/config"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { FieldError } from "./form-parts"
import { ON_CARD } from "./index-row"
import Turnstile from "./turnstile"

export const SIGN_IN_TITLE = "Sign in with your NTU email"

const RESEND_SECONDS = 60

/** A whole address, as autofill and paste give, without the part we add. */
const withoutSuffix = (value: string) => {
  const typed = value.trim()
  return typed.toLowerCase().endsWith(STUDENT_EMAIL_SUFFIX)
    ? typed.slice(0, -STUDENT_EMAIL_SUFFIX.length)
    : typed
}

/** The field with its button beside it, or under it on a phone. */
const FIELD_ROW = "flex gap-2 max-sm:flex-col"

interface Challenge {
  email: string
  id: string
  sentAt: number
  tried?: boolean
}

// Kept when the dialog closes, which a tap beside it does on the way back from
// the mail app. Codes work for 10 minutes.
let pending: Challenge | null = null
const lastChallenge = () =>
  pending && Date.now() - pending.sentAt < 10 * 60_000 ? pending : null

/** The email and code steps of signing in. */
const SignIn = ({
  siteKey,
  purpose,
  bare = false
}: {
  siteKey: string | null
  /** What signing in leads to, when they came to do one thing. */
  purpose?: string
  /** Without its card and heading, for inside a dialog that has both. */
  bare?: boolean
}) => {
  // The page and the request dialog can both show this.
  const uid = useId()
  const [challenge, keepChallenge] = useState(lastChallenge)
  const [tried, setTried] = useState(() => !!challenge?.tried)
  const setChallenge = (next: Challenge | null) => {
    pending = next
    keepChallenge(next)
    setTried(!!next?.tried)
  }
  /** The part before the suffix. */
  const [username, setUsername] = useState("")
  const [code, setCode] = useState("")
  const [token, setToken] = useState<string | null>(null)
  const [resetKey, setResetKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [wait, setWait] = useState(0)
  const emailRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  // Focus follows a change of step, never the first paint.
  const moved = useRef(false)

  const onCodeStep = challenge !== null
  useEffect(() => {
    if (!moved.current) return
    ;(onCodeStep ? codeRef : emailRef).current?.focus()
  }, [onCodeStep])

  useEffect(() => {
    if (!challenge) return
    const tick = () =>
      setWait(
        Math.max(
          0,
          Math.ceil(
            (challenge.sentAt + RESEND_SECONDS * 1000 - Date.now()) / 1000
          )
        )
      )
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [challenge])

  const send = async (address: string) => {
    if (siteKey && !token) {
      setError("Wait for the bot check to finish, then try again.")
      return
    }
    setBusy(true)
    setError(null)
    const reply = await requestCode(address, token)
    setBusy(false)
    // The token is spent either way.
    setToken(null)
    setResetKey((key) => key + 1)
    if (reply.error !== null) return setError(reply.error)
    moved.current = true
    setCode("")
    setWait(RESEND_SECONDS)
    setChallenge({
      email: address,
      id: reply.data.challengeId,
      sentAt: Date.now()
    })
  }

  const verify = async (digits: string) => {
    if (!challenge || busy) return
    if (pending?.id === challenge.id) pending.tried = true
    setTried(true)
    setBusy(true)
    setError(null)
    // A success replaces this component with the next step.
    const failure = await verifyCode(challenge.id, digits)
    setBusy(false)
    setError(failure)
    if (failure === null) pending = null
    else codeRef.current?.select()
  }

  const bot = siteKey ? (
    <Turnstile
      siteKey={siteKey}
      resetKey={resetKey}
      onToken={setToken}
      onError={() =>
        setError("The bot check did not load. Reload the page to try again.")
      }
    />
  ) : null

  // On the page, what this is sits beside the field, to fill the card.
  const layout = cn("grid gap-5", !bare && "md:grid-cols-2 md:gap-8")

  // Said as they type it, not after they send.
  const emailError = username.includes("@")
    ? `Leave out the @ part. We add ${STUDENT_EMAIL_SUFFIX} for you.`
    : error

  if (!challenge)
    return (
      <form
        noValidate
        className={layout}
        onSubmit={(event) => {
          event.preventDefault()
          const address = parseStudentEmail(username + STUDENT_EMAIL_SUFFIX)
          if (!address) {
            setError(
              `Enter the part of your NTU email before ${STUDENT_EMAIL_SUFFIX}.`
            )
            emailRef.current?.focus()
            return
          }
          void send(address)
        }}>
        <div className="space-y-1">
          {!bare && (
            <SectionHeading as="h2" className="text-base tracking-normal">
              {SIGN_IN_TITLE}
            </SectionHeading>
          )}
          <p className="text-muted-foreground text-sm">
            We email you a 6-digit code. There is no password. {purpose}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${uid}-email`}>NTU email</Label>
          <div className={FIELD_ROW}>
            <div className="relative min-w-0 flex-1">
              <Input
                ref={emailRef}
                id={`${uid}-email`}
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="bg-background pr-34 md:pr-30"
                value={username}
                aria-invalid={emailError !== null}
                aria-describedby={cn(
                  `${uid}-email-suffix`,
                  emailError && `${uid}-email-error`
                )}
                onChange={(e) => {
                  setError(null)
                  setUsername(withoutSuffix(e.target.value))
                }}
              />
              <span
                id={`${uid}-email-suffix`}
                className="text-muted-foreground pointer-events-none absolute inset-y-0 right-3 flex items-center text-base md:text-sm">
                {STUDENT_EMAIL_SUFFIX}
              </span>
            </div>
            <Button type="submit" className="sm:w-36" disabled={busy}>
              {busy ? "Sending" : "Email me a code"}
            </Button>
          </div>
          <FieldError id={`${uid}-email-error`} error={emailError} />
          {bot}
        </div>
      </form>
    )

  return (
    <form
      className={layout}
      onSubmit={(event) => {
        event.preventDefault()
        if (code.length === 6) void verify(code)
        else setError("Enter all 6 digits.")
      }}>
      <div className="space-y-1">
        {!bare && (
          <SectionHeading as="h2" className="text-base tracking-normal">
            Enter your code
          </SectionHeading>
        )}
        <p
          className="text-muted-foreground text-sm break-words"
          aria-live="polite">
          We sent a 6-digit code to{" "}
          <span className="text-foreground font-medium">{challenge.email}</span>
          .
        </p>
        <Button
          type="button"
          variant="outline"
          className={cn("mt-2", !bare && ON_CARD)}
          onClick={() => {
            setError(null)
            setUsername(withoutSuffix(challenge.email))
            setChallenge(null)
          }}>
          Change email
        </Button>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${uid}-code`}>Code</Label>
        <div className={FIELD_ROW}>
          <Input
            ref={codeRef}
            id={`${uid}-code`}
            inputMode="numeric"
            autoComplete="one-time-code"
            className="bg-background tabular-nums"
            value={code}
            readOnly={busy}
            aria-invalid={error !== null}
            aria-describedby={error ? `${uid}-code-error` : undefined}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").slice(0, 6)
              if (digits === code) return
              setError(null)
              setCode(digits)
              // Auto-submit only on the first try so editing a wrong code does
              // not burn attempts as digits are changed.
              if (!tried && digits.length === 6) void verify(digits)
            }}
          />
          <Button type="submit" className="sm:w-24" disabled={busy}>
            {busy ? "Checking" : "Sign in"}
          </Button>
        </div>
        <FieldError id={`${uid}-code-error`} error={error} />
        <p className="text-muted-foreground text-sm tabular-nums">
          No email? Check the address and your Junk folder
          {wait > 0 ? (
            `, or resend in ${wait}s.`
          ) : (
            <>
              , or{" "}
              <button
                type="button"
                className={textLinkVariants({ variant: "action" })}
                disabled={busy}
                onClick={() => void send(challenge.email)}>
                resend the code
              </button>
              .
            </>
          )}
        </p>
        {wait === 0 && bot}
      </div>
    </form>
  )
}

export default SignIn
