"use client"

import { useEffect, useRef, useState } from "react"

import { saveProfile, signOut } from "@/hooks/use-swap-me"
import { NAME_MAX, parseName, SWAP_TIMING } from "@/lib/swap/config"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ModalFooter, ModalOption } from "@/components/ui/modal-parts"
import { Switch } from "@/components/ui/switch"
import { TextLink } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { FieldError, useAction } from "./form-parts"
import { ON_CARD } from "./index-row"
import TelegramField from "./telegram-field"

export const SET_UP_TITLE = "Set up Index Marketplace"

const NAME_ERROR = `Use letters only, up to ${NAME_MAX} characters.`

/** A setting with its control on the right, without a box of its own. */
export const SETTING_ROW = "gap-6 bg-transparent p-0"

export const AutoAcceptField = ({
  checked,
  onChange
}: {
  checked: boolean
  onChange: (on: boolean) => void
}) => (
  <ModalOption
    title="Accept matches for me"
    htmlFor="swap-auto"
    hintId="swap-auto-help"
    className={SETTING_ROW}
    // Only what the switch is set to now, so there is one thing to read.
    hint={
      checked
        ? "Your side is accepted straight away. Once the other student accepts, you get each other's contact. Pauses if you do nothing here for a day or a match says you never replied."
        : "We email you each match. If you do not accept in time, your request is paused."
    }>
    <Switch
      id="swap-auto"
      checked={checked}
      onCheckedChange={onChange}
      aria-describedby="swap-auto-help"
    />
  </ModalOption>
)

export const NameField = ({
  value,
  invalid,
  onChange,
  children
}: {
  value: string
  invalid: boolean
  onChange: (name: string) => void
  /** A button on the right of the input. */
  children?: React.ReactNode
}) => (
  <div className="space-y-2">
    <Label htmlFor="swap-name">Name shown to a match (optional)</Label>
    <div className="flex gap-2">
      <Input
        id="swap-name"
        autoComplete="given-name"
        maxLength={NAME_MAX}
        className="bg-background min-w-0 flex-1"
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? "swap-name-error" : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {children}
    </div>
    <FieldError id="swap-name-error" error={invalid ? NAME_ERROR : null} />
  </div>
)

const Onboarding = ({
  email,
  purpose,
  initialName,
  initialAutoAccept,
  focus,
  bare = false
}: {
  email: string
  /** What this leads to, when they came to do one thing. */
  purpose?: string
  initialName: string | null
  initialAutoAccept: boolean
  focus: boolean
  /** Without its card and heading, for inside a dialog that has both. */
  bare?: boolean
}) => {
  const [name, setName] = useState(initialName ?? "")
  const [autoAccept, setAutoAccept] = useState(initialAutoAccept)
  const [consent, setConsent] = useState(false)
  const [nameError, setNameError] = useState(false)
  const [consentError, setConsentError] = useState(false)
  const { busy, error, run } = useAction()
  const introRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (focus) introRef.current?.focus()
  }, [focus])

  return (
    <form
      noValidate
      className={
        bare
          ? "space-y-5"
          : cn(cardVariants(), "mx-auto w-full max-w-xl space-y-5 p-5")
      }
      onSubmit={(event) => {
        event.preventDefault()
        const parsed = parseName(name)
        setNameError(parsed === undefined)
        setConsentError(!consent)
        if (parsed === undefined || !consent) return
        void run(() => saveProfile({ name: parsed, autoAccept }, true))
      }}>
      <div ref={introRef} tabIndex={-1} className="space-y-1 outline-none">
        {!bare && <SectionHeading as="h3">{SET_UP_TITLE}</SectionHeading>}
        <p className="text-muted-foreground text-sm break-words">
          Signed in as {email}. {purpose}
        </p>
      </div>
      <TelegramField className={bare ? undefined : "bg-background"} />
      <AutoAcceptField checked={autoAccept} onChange={setAutoAccept} />
      <NameField value={name} invalid={nameError} onChange={setName} />
      <div className="space-y-2">
        <p className="text-sm font-medium">What happens to your data</p>
        <ul id="swap-consent-list" className="list-disc space-y-1 pl-5 text-sm">
          <li>
            NTUMods stores your NTU email, your Telegram username if you connect
            it, and your swap requests. We email you about matches, vacancies in
            indexes you want and whether you swapped.
          </li>
          <li>
            Once you both accept, a student you match with gets your name and
            your Telegram username, or your NTU email if you have not connected
            Telegram. &quot;Accept matches for me&quot; counts as accepting
            every match in advance.
          </li>
          <li>
            Your account is deleted {SWAP_TIMING.retentionDays} days after
            add/drop, or whenever you delete it. We permanently keep a log of
            what you did here, such as sign-ins, requests and matches, to see
            how it is used. It has a coded id, not your email, name or Telegram
            username.
          </li>
        </ul>
      </div>
      <div className="space-y-2">
        <div className="flex items-start gap-3">
          <Checkbox
            id="swap-consent"
            className="bg-background mt-0.5"
            checked={consent}
            aria-invalid={consentError}
            aria-describedby={
              consentError
                ? "swap-consent-list swap-consent-error"
                : "swap-consent-list"
            }
            onCheckedChange={(value) => {
              setConsent(value === true)
              setConsentError(false)
            }}
          />
          <Label htmlFor="swap-consent" className="leading-normal font-normal">
            I agree to this
          </Label>
        </div>
        <p className="text-muted-foreground pl-7 text-sm">
          Read the <TextLink href="/privacy">Privacy Policy</TextLink> and{" "}
          <TextLink href="/terms">Terms of Use</TextLink>.
        </p>
        <FieldError
          id="swap-consent-error"
          error={consentError ? "Tick the box to continue." : null}
        />
      </div>
      <FieldError error={error} />
      <ModalFooter>
        <Button
          type="button"
          variant="outline"
          className={bare ? undefined : ON_CARD}
          disabled={busy}
          onClick={() => void run(signOut)}>
          Sign out
        </Button>
        <Button type="submit" disabled={busy}>
          Continue
        </Button>
      </ModalFooter>
    </form>
  )
}

export default Onboarding
