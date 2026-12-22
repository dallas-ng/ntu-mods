"use client"

import { useEffect, useRef, useState } from "react"

import { saveProfile, signOut } from "@/hooks/use-swap-me"
import { NAME_MAX, parseName, RETENTION_DAYS } from "@/lib/swap/config"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { FieldError, useAction } from "./form-parts"

const NAME_ERROR = `Use letters only, up to ${NAME_MAX} characters.`

/** The name and auto accept fields, shared with Settings. */
export const ProfileFields = ({
  name,
  autoAccept,
  nameError,
  onName,
  onAutoAccept
}: {
  name: string
  autoAccept: boolean
  nameError: boolean
  onName: (name: string) => void
  onAutoAccept: (on: boolean) => void
}) => (
  <>
    <div className="space-y-2">
      <Label htmlFor="swap-name">Name shown to a match (optional)</Label>
      <Input
        id="swap-name"
        autoComplete="given-name"
        maxLength={NAME_MAX}
        className="bg-background max-w-xs"
        value={name}
        aria-invalid={nameError}
        aria-describedby={nameError ? "swap-name-error" : undefined}
        onChange={(e) => onName(e.target.value)}
      />
      <FieldError id="swap-name-error" error={nameError ? NAME_ERROR : null} />
    </div>
    <div className="flex items-start gap-3">
      <Switch
        id="swap-auto"
        checked={autoAccept}
        onCheckedChange={onAutoAccept}
        aria-describedby="swap-auto-help"
      />
      <div className="space-y-1">
        <Label htmlFor="swap-auto">Accept matches for me</Label>
        <p id="swap-auto-help" className="text-muted-foreground text-xs">
          Skips your accept step. The other student gets your email and name as
          soon as they accept, or straight away if they have this on too.
        </p>
      </div>
    </div>
  </>
)

const Onboarding = ({
  email,
  initialName,
  initialAutoAccept,
  focus
}: {
  email: string
  initialName: string | null
  initialAutoAccept: boolean
  focus: boolean
}) => {
  const [name, setName] = useState(initialName ?? "")
  const [autoAccept, setAutoAccept] = useState(initialAutoAccept)
  const [consent, setConsent] = useState(false)
  const [nameError, setNameError] = useState(false)
  const [consentError, setConsentError] = useState(false)
  const { busy, error, run } = useAction()
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (focus) headingRef.current?.focus()
  }, [focus])

  return (
    <form
      noValidate
      className={cn(cardVariants(), "space-y-4 p-5")}
      onSubmit={(event) => {
        event.preventDefault()
        const parsed = parseName(name)
        setNameError(parsed === undefined)
        setConsentError(!consent)
        if (parsed === undefined || !consent) return
        void run(() => saveProfile({ name: parsed, autoAccept }, true))
      }}>
      <SectionHeading
        as="h3"
        ref={headingRef}
        tabIndex={-1}
        className="outline-none">
        Set up index swap
      </SectionHeading>
      <p className="text-muted-foreground text-sm break-words">
        Signed in as {email}.
      </p>
      <ProfileFields
        name={name}
        autoAccept={autoAccept}
        nameError={nameError}
        onName={setName}
        onAutoAccept={setAutoAccept}
      />
      <div className="space-y-2">
        <div className="flex items-start gap-3">
          <Checkbox
            id="swap-consent"
            className="bg-background mt-0.5"
            checked={consent}
            aria-invalid={consentError}
            aria-describedby={consentError ? "swap-consent-error" : undefined}
            onCheckedChange={(value) => {
              setConsent(value === true)
              setConsentError(false)
            }}
          />
          <Label htmlFor="swap-consent" className="leading-normal font-normal">
            <span>
              I agree that NTUMods stores my NTU email and swap requests, emails
              me about matches and alerts, and shares my email and name with a
              student I match with once we both accept. With the switch on, I
              accept every match in advance. This data is deleted{" "}
              {RETENTION_DAYS} days after add/drop, or whenever I delete it.
            </span>
          </Label>
        </div>
        <p className="text-muted-foreground pl-7 text-xs">
          Read the <TextLink href="/privacy">Privacy Policy</TextLink> and{" "}
          <TextLink href="/terms">Terms of Use</TextLink>.
        </p>
        <FieldError
          id="swap-consent-error"
          error={consentError ? "Tick the box to continue." : null}
        />
      </div>
      <FieldError error={error} />
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={busy}>
          Continue
        </Button>
        <button
          type="button"
          className={cn(textLinkVariants({ variant: "action" }), "text-sm")}
          disabled={busy}
          onClick={() => void run(signOut)}>
          Sign out
        </button>
      </div>
    </form>
  )
}

export default Onboarding
