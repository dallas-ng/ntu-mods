"use client"

import { useState } from "react"

import {
  connectTelegram,
  disconnectTelegram,
  useSwapMe
} from "@/hooks/use-swap-me"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalOption } from "@/components/ui/modal-parts"

import { FieldError, useAction } from "./form-parts"

/** Lets a match reach them on Telegram, so it never gets their NTU email. */
const TelegramField = ({ className }: { className?: string }) => {
  const { me } = useSwapMe()
  const { busy, error, run } = useAction()
  const [removing, setRemoving] = useState(false)
  if (!me?.signedIn || (!me.telegram && !me.telegramReady)) return null

  return (
    <div className="space-y-2">
      <ModalOption
        title={
          me.telegram ? "Your email is hidden" : "Hide your email (recommended)"
        }
        hint={
          me.telegram
            ? `A match sees @${me.telegram} on Telegram, not your NTU email.`
            : "Connect Telegram and a match sees your Telegram username instead of your NTU email. Without it, they see your email."
        }
        className={className}>
        <Button
          type="button"
          variant={me.telegram ? "outline" : "default"}
          size="sm"
          className="w-24"
          disabled={busy}
          onClick={() =>
            me.telegram ? setRemoving(true) : void run(connectTelegram)
          }>
          {me.telegram ? "Remove" : "Connect"}
        </Button>
      </ModalOption>
      <FieldError error={error} />
      {removing && (
        <ConfirmDialog
          open
          onOpenChange={setRemoving}
          title="Remove Telegram?"
          description="Your matches see your NTU email instead, including any you have now."
          confirmLabel="Remove"
          onConfirm={() => run(disconnectTelegram, "Telegram removed")}
        />
      )}
    </div>
  )
}

export default TelegramField
