"use client"

import { useEffect, useId, useRef, useState } from "react"

import { saveProfile, signOut } from "@/hooks/use-swap-me"
import { sgtDay, singaporeDateParts } from "@/lib/singapore-time"
import { NAME_MAX } from "@/lib/swap/config"
import type { SignedIn } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  ModalFooter,
  ModalOption,
  ModalSection
} from "@/components/ui/modal-parts"
import { Switch } from "@/components/ui/switch"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { FieldError, SETTING_ROW, useAction } from "./form-parts"
import TelegramField from "./telegram-field"

export const SET_UP_TITLE = "Set up Index Marketplace"
export const CHECK_TITLE = "Check your settings"

const NAME_ERROR = `Use letters only, up to ${NAME_MAX} characters.`

export const AutoAcceptField = ({
  checked,
  onChange
}: {
  checked: boolean
  onChange: (on: boolean) => void
}) => {
  const uid = useId()
  return (
    <ModalOption
      title="Accept matches for me"
      htmlFor={`${uid}-auto`}
      hintId={`${uid}-auto-help`}
      className={SETTING_ROW}
      // Only what the switch is set to now, so there is one thing to read.
      hint={
        checked
          ? "You accept every match in advance. Pauses if you do nothing here for a day or a match says you never replied."
          : "We email you each match. If you do not accept in time, your request is paused."
      }>
      <Switch
        id={`${uid}-auto`}
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby={`${uid}-auto-help`}
      />
    </ModalOption>
  )
}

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
}) => {
  const uid = useId()
  return (
    <div className="space-y-2">
      <Label htmlFor={`${uid}-name`}>Name shown to a match (optional)</Label>
      <div className="flex gap-2">
        <Input
          id={`${uid}-name`}
          autoComplete="given-name"
          maxLength={NAME_MAX}
          className="bg-background min-w-0 flex-1"
          value={value}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${uid}-name-error` : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
        {children}
      </div>
      <FieldError
        id={`${uid}-name-error`}
        error={invalid ? NAME_ERROR : null}
      />
    </div>
  )
}

/** What ticking the box agrees to. */
const dataUse = (expiresAt: number) => [
  {
    title: "Contact",
    text: "Shown only to a student you match with, once you both accept. They get your Telegram username, or your NTU email without one."
  },
  {
    title: "Emails",
    text: "Matches, vacancies in indexes you want, and whether you swapped."
  },
  {
    title: "Account",
    text: (
      <>
        Deleted automatically on{" "}
        <time dateTime={singaporeDateParts(new Date(expiresAt)).iso}>
          {sgtDay(expiresAt)}
        </time>
        .
      </>
    )
  },
  {
    title: "Activity log",
    text: "What you did here. Always kept, without your email, name or Telegram username."
  }
]

const Onboarding = ({
  me,
  purpose,
  focus,
  bare = false,
  onChecked
}: {
  me: SignedIn
  /** What this leads to, when they came to do one thing. */
  purpose?: string
  focus: boolean
  /** Without its card and heading, for inside a dialog that has both. */
  bare?: boolean
  /** Called once an account that was set up before has its settings checked. */
  onChecked?: () => void
}) => {
  const uid = useId()
  const [autoAccept, setAutoAccept] = useState(me.autoAccept)
  const [consent, setConsent] = useState(false)
  const [consentError, setConsentError] = useState(false)
  const { busy, error, run } = useAction()
  const introRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (focus) introRef.current?.focus()
  }, [focus])

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault()
        const profile = { name: me.name, autoAccept }
        // Agreed before: only a changed setting needs saving.
        if (me.onboarded)
          return void run(async () => {
            const failed =
              autoAccept === me.autoAccept
                ? null
                : await saveProfile(profile, "auto_accept")
            if (failed === null) onChecked?.()
            return failed
          })
        setConsentError(!consent)
        if (consent) void run(() => saveProfile(profile, "onboarding"))
      }}>
      <div ref={introRef} tabIndex={-1} className="space-y-1 outline-none">
        {!bare && (
          <SectionHeading as="h2" className="text-base tracking-normal">
            {SET_UP_TITLE}
          </SectionHeading>
        )}
        <p className="text-muted-foreground text-sm break-words">
          Signed in as {me.email}.{" "}
          <button
            type="button"
            className={textLinkVariants({ variant: "action" })}
            disabled={busy}
            onClick={() => void run(signOut)}>
            Sign out
          </button>
          {purpose && <span className="block">{purpose}</span>}
        </p>
      </div>
      <div
        className={cn(
          "grid gap-6 border-y py-5",
          !bare && "lg:grid-cols-2 lg:gap-10"
        )}>
        <ModalSection title="Your settings">
          {/* The hints are read here, not glanced at, so they match the text
              beside them. */}
          <div
            className={cn(
              "divide-y rounded-lg px-4 *:py-4 [&_p]:text-sm",
              bare ? "bg-muted" : "bg-background"
            )}>
            <TelegramField onCard={bare} />
            <AutoAcceptField checked={autoAccept} onChange={setAutoAccept} />
          </div>
        </ModalSection>
        <ModalSection title="How we use your details">
          <dl id={`${uid}-consent-list`} className="space-y-3 text-sm">
            {dataUse(me.expiresAt).map(({ title, text }) => (
              <div key={title} className="grid grid-cols-[5.5rem_1fr] gap-x-4">
                <dt className="text-muted-foreground">{title}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </ModalSection>
      </div>
      <div
        className={cn(
          "space-y-4",
          !bare &&
            "sm:flex sm:items-center sm:justify-between sm:gap-6 sm:space-y-0"
        )}>
        <div className="space-y-2">
          {!me.onboarded && (
            <>
              <div className="flex items-start gap-3">
                <Checkbox
                  id={`${uid}-consent`}
                  className="bg-background border-muted-foreground mt-0.5"
                  checked={consent}
                  aria-invalid={consentError}
                  aria-describedby={
                    consentError
                      ? `${uid}-consent-list ${uid}-consent-error`
                      : `${uid}-consent-list`
                  }
                  onCheckedChange={(value) => {
                    setConsent(value === true)
                    setConsentError(false)
                  }}
                />
                <div className="space-y-0.5 text-sm">
                  <Label
                    htmlFor={`${uid}-consent`}
                    className="block leading-normal">
                    I agree that NTUMods stores my details and gives my contact
                    to students I match with.
                  </Label>
                  <p className="text-muted-foreground">
                    More in the{" "}
                    <TextLink href="/privacy">Privacy Policy</TextLink> and{" "}
                    <TextLink href="/terms">Terms of Use</TextLink>.
                  </p>
                </div>
              </div>
              <FieldError
                id={`${uid}-consent-error`}
                error={consentError ? "Tick the box to continue." : null}
              />
            </>
          )}
          <FieldError error={error} />
        </div>
        <ModalFooter>
          <Button type="submit" className="sm:w-24" disabled={busy}>
            {busy ? "Saving" : "Continue"}
          </Button>
        </ModalFooter>
      </div>
    </form>
  )
}

export default Onboarding
