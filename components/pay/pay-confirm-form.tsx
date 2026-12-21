"use client"

import { useActionState, useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { confirmPaySide, type PayConfirmState } from "@/app/team/pay-confirm/actions"

/**
 * One side's confirmation. Nothing is pre-ticked: the person must press the
 * button themselves. Individuals can raise a dispute instead (never counts as
 * confirmed). The server re-checks identity — these hidden fields are not trusted.
 */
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
  const [disputing, setDisputing] = useState(false)
  const done = state.ok
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="week" value={week} />
      <input type="hidden" name="side" value={side} />
      <input type="hidden" name="outcome" value={disputing ? "disputed" : "confirmed"} />
      <p className="text-sm leading-relaxed text-foreground">{statement}</p>
      {disputing && !done && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`reason-${barberId}-${week}`}>What is wrong with this week&apos;s pay?</Label>
          <Textarea id={`reason-${barberId}-${week}`} name="reason" required maxLength={500} rows={3} />
        </div>
      )}
      {!done && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" disabled={pending} variant={disputing ? "destructive" : "default"} className="w-full sm:w-auto">
            {pending ? "Recording…" : disputing ? "Submit dispute" : label}
          </Button>
          {side === "individual" && (
            <Button type="button" variant="outline" disabled={pending} onClick={() => setDisputing((d) => !d)} className="w-full sm:w-auto">
              {disputing ? "Cancel" : "Raise dispute"}
            </Button>
          )}
        </div>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {done && state.message && (
        <p role="status" className="text-sm text-foreground">
          {state.message}
        </p>
      )}
    </form>
  )
}
