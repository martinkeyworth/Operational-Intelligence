"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { AttestationField } from "@/components/attestation-field"
import { confirmTakingsAsManager, type TakingsConfirmState } from "@/app/team/takings-confirm/actions"

export function TakingsConfirmForm({ barberId, weekEnding, stale }: { barberId: number; weekEnding: string; stale: boolean }) {
  const [state, action, pending] = useActionState<TakingsConfirmState, FormData>(confirmTakingsAsManager, { ok: false })
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="weekEnding" value={weekEnding} />
      <AttestationField disabled={pending} />
      <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Confirming…" : stale ? "Re-attest and re-confirm" : "Confirm takings"}
      </Button>
      {state.error ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}
      {state.ok && state.message ? <p className="text-sm text-muted-foreground">{state.message}</p> : null}
    </form>
  )
}
