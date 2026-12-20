"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { confirmPaySide, type PayConfirmState } from "@/app/team/pay-confirm/actions"

export function PayConfirmForm({
  barberId,
  week,
  side,
  label,
  statement,
}: {
  barberId: number
  week: string
  side: "individual" | "manager"
  label: string
  statement: string
}) {
  const [state, action, pending] = useActionState<PayConfirmState, FormData>(confirmPaySide, { ok: false })
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="week" value={week} />
      <input type="hidden" name="side" value={side} />
      <p className="text-sm leading-relaxed text-foreground">{statement}</p>
      <Button type="submit" disabled={pending || state.ok} className="w-full sm:w-auto sm:self-start">
        {pending ? "Recording…" : label}
      </Button>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state.ok && state.message && (
        <p role="status" className="text-sm text-foreground">
          {state.message}
        </p>
      )}
    </form>
  )
}
