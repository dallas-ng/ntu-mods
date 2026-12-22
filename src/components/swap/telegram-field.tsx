"use client"

import { useState } from "react"

import {
  connectTelegram,
  disconnectTelegram,
  useSwapMe
} from "@/hooks/use-swap-me"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalOption } from "@/components/ui/modal-parts"

import { FieldError, SETTING_ROW, useAction } from "./form-parts"
import { ON_CARD } from "./index-row"

/** Lets a match reach them on Telegram, so it never gets their NTU email. */
const TelegramField = ({ onCard = false }: { onCard?: boolean }) => {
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
            : "With Telegram, a match sees your username, not your NTU email."
        }
        className={SETTING_ROW}>
        <Button
          type="button"
          variant={me.telegram ? "outline" : "default"}
          size="sm"
          className={cn("w-24", onCard && me.telegram && ON_CARD)}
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
