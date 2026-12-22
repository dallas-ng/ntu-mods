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
import { ModalOption } from "@/components/ui/modal-parts"
import { Switch } from "@/components/ui/switch"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { FieldError, useAction } from "./form-parts"

const NAME_ERROR = `Use letters only, up to ${NAME_MAX} characters.`

/** The auto accept and name fields, shared with Settings. */
export const ProfileFields = ({
  name,
  autoAccept,
  nameError,
  onName,
  onAutoAccept,
  optionClassName
}: {
  name: string
  autoAccept: boolean
  nameError: boolean
  onName: (name: string) => void
  onAutoAccept: (on: boolean) => void
  optionClassName?: string
}) => (
  <>
    <ModalOption
      title="Accept matches automatically"
      htmlFor="swap-auto"
      hintId="swap-auto-help"
      className={cn("[&_p]:text-sm", optionClassName)}
      hint={
        <>
          <span className="block">
            On: the swap goes ahead as soon as the other student agrees, and
            they get your email and name. Pauses if you do nothing here for 3
            days, or a match says you never replied.
          </span>
          <span className="mt-2 block">
            Off: we email you first. If you do not accept within 24 hours, your
            request is paused.
          </span>
        </>
      }>
      <Switch
        id="swap-auto"
        checked={autoAccept}
        onCheckedChange={onAutoAccept}
        aria-describedby="swap-auto-help"
      />
    </ModalOption>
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
      className={cn(cardVariants(), "mx-auto w-full max-w-xl space-y-6 p-5")}
      onSubmit={(event) => {
        event.preventDefault()
        const parsed = parseName(name)
        setNameError(parsed === undefined)
        setConsentError(!consent)
        if (parsed === undefined || !consent) return
        void run(() => saveProfile({ name: parsed, autoAccept }, true))
      }}>
      <div className="space-y-1">
        <SectionHeading
          as="h3"
          ref={headingRef}
          tabIndex={-1}
          className="outline-none">
          Set up index swap
        </SectionHeading>
        <p className="text-muted-foreground text-sm break-words">
          Signed in as {email}
        </p>
      </div>
      <ProfileFields
        name={name}
        autoAccept={autoAccept}
        nameError={nameError}
        onName={setName}
        onAutoAccept={setAutoAccept}
        optionClassName="bg-background p-4"
      />
      <div className="space-y-2">
        <p className="text-sm font-medium">What happens to your data</p>
        <ul id="swap-consent-list" className="list-disc space-y-1 pl-5 text-sm">
          <li>
            NTUMods stores your NTU email and swap requests, and emails you
            about matches, alerts and whether you swapped.
          </li>
          <li>
            Your email and name go to a student you match with once you both
            accept. Accepting automatically counts as accepting every match in
            advance.
          </li>
          <li>
            Everything is deleted {RETENTION_DAYS} days after add/drop, or
            whenever you delete it.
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
