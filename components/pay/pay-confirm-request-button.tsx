"use client"

import { useState, useTransition } from "react"
import { Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { sendPayConfirmationRequest } from "@/app/pay-oversight/request-actions"
import type { RequestResult } from "@/lib/pay-confirm-request-shared"

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  })

export function PayConfirmRequestButton({
  personId,
  personName,
  outstanding,
  maskedRecipient,
  lastSent,
}: {
  personId: number
  personName: string
  outstanding: number
  maskedRecipient: string | null
  lastSent: { at: string; status: string; emailLogId: number } | null
}) {
  const [confirming, setConfirming] = useState(false)
  const [result, setResult] = useState<RequestResult | null>(null)
  const [pending, start] = useTransition()

  const send = () =>
    start(async () => {
      const r = await sendPayConfirmationRequest(personId)
      setResult(r)
      setConfirming(false)
    })

  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-xs text-muted-foreground">
        {lastSent
          ? `Last request: ${when(lastSent.at)} (${lastSent.status}, email log #${lastSent.emailLogId})`
          : "No pay-confirmation request sent yet."}
      </p>
      {!maskedRecipient ? (
        <p className="text-xs text-destructive">No app login email — cannot send.</p>
      ) : !confirming ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
          disabled={pending || outstanding === 0}
          onClick={() => setConfirming(true)}
        >
          <Mail className="h-4 w-4" aria-hidden="true" />
          Email pay-confirmation request
        </Button>
      ) : (
        <div role="group" aria-label="Confirm send" className="flex flex-col gap-2 rounded-md border border-border p-3">
          <p className="leading-relaxed text-foreground">
            Send one email to {personName} at {maskedRecipient} listing {outstanding} outstanding{" "}
            {outstanding === 1 ? "week" : "weeks"}?
            {lastSent ? " A request has already been sent before." : ""}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" size="sm" onClick={send} disabled={pending}>
              {pending ? "Sending…" : "Send email"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {result && (
        <div role="status" className={`text-xs leading-relaxed ${result.ok ? "text-foreground" : "text-destructive"}`}>
          {result.ok ? (
            <>
              Sent to {result.maskedRecipient} · email log #{result.emailLogId ?? "?"} · weeks ending{" "}
              {result.weeks.join(", ")}
            </>
          ) : (
            <>
              Not sent: {result.error}
              {result.emailLogId ? ` (email log #${result.emailLogId})` : ""}
            </>
          )}
        </div>
      )}
    </div>
  )
}
