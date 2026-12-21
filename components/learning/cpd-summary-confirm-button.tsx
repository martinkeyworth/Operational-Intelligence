"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { confirmCpdSummary, type ConfirmState } from "@/app/learning/cpd-chase-summaries/actions"

export function CpdSummaryConfirmButton({ actionKey }: { actionKey: string }) {
  const [state, action, pending] = useActionState<ConfirmState, FormData>(confirmCpdSummary, { ok: false })
  if (state.ok) return <p className="text-sm text-muted-foreground">Confirmed.</p>
  return (
    <form action={action} className="flex flex-col gap-2 sm:items-end">
      <input type="hidden" name="key" value={actionKey} />
      <Button type="submit" size="sm" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Confirming…" : "Confirm reviewed and being actioned"}
      </Button>
      {state.error ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}
    </form>
  )
}
