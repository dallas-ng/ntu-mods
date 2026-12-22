"use client"

import { useEffect, useRef, useState } from "react"

import {
  changeRequest,
  deleteAccount,
  saveProfile,
  signOut
} from "@/hooks/use-swap-me"
import { parseName } from "@/lib/swap/config"
import type { SwapPhase } from "@/lib/swap/phase"
import type { MyRequest, MyWatch, SwapMe } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { SectionHeading } from "@/components/header"

import { FieldError, useAction, WatchButton } from "./form-parts"
import { IndexVacancy } from "./index-vacancy"
import MatchCard, { ClosedMatchRow } from "./match-card"
import { ProfileFields } from "./onboarding"
import RequestForm from "./request-form"
import { sgtDay, type Prefill } from "./utils"

type SignedIn = Extract<SwapMe, { signedIn: true }>

const statusText = (status: MyRequest["status"], phase: SwapPhase | null) => {
  if (status === "matched") return "Matched"
  if (status === "stale") return "Paused: you did not answer a match in time"
  if (status === "done") return "Swapped"
  if (status === "cancelled") return "Cancelled"
  if (phase === "posting") return "Waiting for matching to start"
  if (phase === "ended") return "Not matched"
  return "Looking for a match"
}

const RequestRow = ({
  request,
  phase,
  semester,
  watches,
  open
}: {
  request: MyRequest
  phase: SwapPhase | null
  semester: string
  watches: MyWatch[]
  open: boolean
}) => {
  const { busy, error, run } = useAction()
  const [confirming, setConfirming] = useState(false)
  const { have, wants, status, id } = request
  const live = status === "open" || status === "matched" || status === "stale"

  return (
    <li className={cn(cardVariants(), "space-y-2 p-4 text-sm")}>
      <p className="font-medium">
        {have.code} {have.index}
      </p>
      <p className="text-muted-foreground">{statusText(status, phase)}</p>
      <ol className="list-inside list-decimal space-y-1">
        {wants.map((want) => (
          <li key={`${want.code}:${want.index}`}>
            {want.code} {want.index}{" "}
            {live && (
              <>
                <IndexVacancy {...want} semester={semester} />{" "}
                {open && (
                  <WatchButton
                    target={want}
                    watches={watches}
                    source="swap_page"
                  />
                )}
              </>
            )}
          </li>
        ))}
      </ol>
      {live && (
        <div className="flex gap-2">
          {status === "stale" && open && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                run(() => changeRequest(id, "reopen"), "Request reopened")
              }>
              Reopen
            </Button>
          )}
          {/* A matched request is answered from its match instead. */}
          {status !== "matched" && (
            <Button
              variant="outline"
              size="sm"
              className={controlOnCard}
              disabled={busy}
              onClick={() => setConfirming(true)}>
              Cancel request
            </Button>
          )}
        </div>
      )}
      <FieldError error={error} />
      {confirming && (
        <ConfirmDialog
          open
          onOpenChange={setConfirming}
          title="Cancel this request?"
          description="It comes off the board and is no longer matched."
          confirmLabel="Cancel request"
          destructive
          onConfirm={() =>
            run(() => changeRequest(id, "cancel"), "Request cancelled")
          }
        />
      )}
    </li>
  )
}

const Settings = ({ me }: { me: SignedIn }) => {
  const [name, setName] = useState(me.name ?? "")
  const [autoAccept, setAutoAccept] = useState(me.autoAccept)
  const [nameError, setNameError] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const save = useAction()
  const leave = useAction()

  return (
    <section className="space-y-3">
      <SectionHeading>Settings</SectionHeading>
      <form
        noValidate
        className={cn(cardVariants(), "space-y-4 p-5")}
        onSubmit={(event) => {
          event.preventDefault()
          const parsed = parseName(name)
          setNameError(parsed === undefined)
          if (parsed === undefined) return
          void save.run(
            () => saveProfile({ name: parsed, autoAccept }, false),
            "Settings saved"
          )
        }}>
        <p className="text-muted-foreground text-sm break-words">
          Signed in as {me.email}. We delete this account and its requests on{" "}
          {sgtDay(me.expiresAt)}.
        </p>
        <ProfileFields
          name={name}
          autoAccept={autoAccept}
          nameError={nameError}
          onName={setName}
          onAutoAccept={setAutoAccept}
        />
        <FieldError error={save.error} />
        <Button type="submit" disabled={save.busy}>
          Save
        </Button>
      </form>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={leave.busy}
          onClick={() => leave.run(signOut)}>
          Sign out
        </Button>
        <Button
          variant="ghost"
          className="text-destructive hover:text-destructive"
          disabled={leave.busy}
          onClick={() => setDeleting(true)}>
          Delete everything
        </Button>
      </div>
      <FieldError error={leave.error} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete everything?"
        description="Your account, requests, matches and watched indexes are deleted now. This cannot be undone."
        confirmLabel="Delete everything"
        destructive
        onConfirm={() => leave.run(deleteAccount, "Everything deleted")}
      />
    </section>
  )
}

const Dashboard = ({
  me,
  semester,
  phase,
  open,
  prefill,
  prefillNonce,
  focus
}: {
  me: SignedIn
  semester: string
  phase: SwapPhase | null
  /** Posting, reopening and watching are allowed. */
  open: boolean
  prefill: Prefill
  prefillNonce: number
  focus: boolean
}) => {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const prefilled = prefill.have !== null || prefill.wants.length > 0

  useEffect(() => {
    if (focus && !(prefilled && open)) headingRef.current?.focus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Matches waiting on this student come first, then the rest.
  const matches = me.matches
    .filter((m) => m.status === "proposed" || m.status === "accepted")
    .sort(
      (a, b) =>
        Number(a.status !== "proposed" || a.iAccepted) -
        Number(b.status !== "proposed" || b.iAccepted)
    )
  // The server accepts reports for a week after a match closes.
  const [now] = useState(Date.now)
  const closed = me.matches.filter(
    (m) => m.closedAt !== null && m.closedAt > now - 7 * 86_400_000
  )
  const live = me.requests.filter(
    (r) => r.status !== "done" && r.status !== "cancelled"
  ).length

  return (
    <div className="space-y-8">
      <section className="space-y-3" aria-live="polite">
        <SectionHeading ref={headingRef} tabIndex={-1} className="outline-none">
          Matches
        </SectionHeading>
        {matches.length ? (
          <ul className="space-y-3">
            {matches.map((match) => (
              <MatchCard key={match.id} match={match} />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            No matches yet. We email you when there is one.
          </p>
        )}
        {closed.length > 0 && (
          <ul className={cn(cardVariants(), "divide-y px-4 text-sm")}>
            {closed.map((match) => (
              <ClosedMatchRow key={match.id} match={match} />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <SectionHeading>My requests</SectionHeading>
        {me.requests.length > 0 && (
          <ul className="space-y-3">
            {me.requests.map((request) => (
              <RequestRow
                key={request.id}
                request={request}
                phase={phase}
                semester={semester}
                watches={me.watches}
                open={open}
              />
            ))}
          </ul>
        )}
        {open ? (
          <RequestForm
            key={prefillNonce}
            semester={semester}
            prefill={prefill}
            matchingOpen={phase === "matching"}
            liveRequests={live}
            watches={me.watches}
            focus={prefilled}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            New requests are not open right now.
          </p>
        )}
      </section>

      {me.watches.length > 0 && (
        <section className="space-y-3">
          <SectionHeading>Watched indexes</SectionHeading>
          <p className="text-muted-foreground text-sm">
            We email you when one of these has a vacancy.
          </p>
          <ul className={cn(cardVariants(), "divide-y px-4 text-sm")}>
            {me.watches.map((watch) => (
              <li
                key={`${watch.code}:${watch.index}`}
                className="flex items-center justify-between gap-3 py-3">
                <span>
                  {watch.code} {watch.index}{" "}
                  <IndexVacancy {...watch} semester={semester} />
                </span>
                <span className="flex items-center gap-2">
                  <WatchButton
                    target={watch}
                    watches={me.watches}
                    source="swap_page"
                  />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Settings me={me} />
    </div>
  )
}

export default Dashboard
