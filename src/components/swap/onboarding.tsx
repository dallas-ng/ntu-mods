"use client"

import { Fragment, useEffect, useId, useRef, useState } from "react"

import { saveProfile, signOut } from "@/hooks/use-swap-me"
import { NAME_MAX, parseName, SWAP_TIMING } from "@/lib/swap/config"
import type { SignedIn } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ModalFooter, ModalOption } from "@/components/ui/modal-parts"
import { Switch } from "@/components/ui/switch"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { FieldError, SETTING_ROW, useAction } from "./form-parts"
import TelegramField from "./telegram-field"

export const SET_UP_TITLE = "Set up Index Marketplace"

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
          ? "You accept every match in advance, so you get each other's contact once they accept. Pauses if you do nothing here for a day or a match says you never replied."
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
const DATA_USE = [
  ["We store", "Your NTU email, name, Telegram username and requests."],
  ["We email you", "About matches, vacancies and whether you swapped."],
  [
    "A match gets",
    "Your name and Telegram username once you both accept, or your NTU email if you have not connected Telegram."
  ],
  [
    "We delete",
    `Your account ${SWAP_TIMING.retentionDays} days after add/drop, or when you choose.`
  ],
  [
    "We keep",
    "A permanent log of what you do here, to see how it is used. It has a coded id, not your email, name or Telegram username."
  ]
]

const Onboarding = ({
  me,
  purpose,
  focus,
  bare = false
}: {
  me: SignedIn
  /** What this leads to, when they came to do one thing. */
  purpose?: string
  focus: boolean
  /** Without its card and heading, for inside a dialog that has both. */
  bare?: boolean
}) => {
  const uid = useId()
  const [name, setName] = useState(me.name ?? "")
  const [autoAccept, setAutoAccept] = useState(me.autoAccept)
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
      className="space-y-5"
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
          "grid gap-5",
          !bare && "lg:grid-cols-2 lg:gap-10 lg:border-t lg:pt-5"
        )}>
        <div
          className={cn(
            "divide-y self-start border-y *:py-4",
            !bare && "lg:border-y-0 lg:*:first:pt-0"
          )}>
          <TelegramField onCard={!bare} />
          <AutoAcceptField checked={autoAccept} onChange={setAutoAccept} />
          <NameField value={name} invalid={nameError} onChange={setName} />
        </div>
        <div className="space-y-5">
          <section className="space-y-3">
            <SectionHeading as="h3" className="text-sm">
              What happens to your data
            </SectionHeading>
            <dl
              id={`${uid}-consent-list`}
              className="grid gap-x-4 text-sm sm:grid-cols-[6rem_1fr] sm:gap-y-2">
              {DATA_USE.map(([label, text]) => (
                <Fragment key={label}>
                  <dt className="font-medium">{label}</dt>
                  <dd className="text-muted-foreground max-sm:mb-2">{text}</dd>
                </Fragment>
              ))}
            </dl>
          </section>
          <div className="space-y-2">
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
              <p className="text-muted-foreground text-sm">
                <Label
                  htmlFor={`${uid}-consent`}
                  className="text-foreground inline leading-normal">
                  I agree to this.
                </Label>{" "}
                Read the <TextLink href="/privacy">Privacy Policy</TextLink> and{" "}
                <TextLink href="/terms">Terms of Use</TextLink>.
              </p>
            </div>
            <FieldError
              id={`${uid}-consent-error`}
              error={consentError ? "Tick the box to continue." : null}
            />
          </div>
          <FieldError error={error} />
          <ModalFooter>
            <Button type="submit" disabled={busy}>
              Continue
            </Button>
          </ModalFooter>
        </div>
      </div>
    </form>
  )
}

export default Onboarding
