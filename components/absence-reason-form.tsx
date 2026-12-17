"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { confirmAbsenceReason, type ReasonState } from "@/app/admin/holiday/actions"
import { ABSENCE_REASONS, ABSENCE_REASON_LABEL, type AbsenceReason } from "@/lib/holiday-deduction-shared"

export function AbsenceReasonForm({
  barberId,
  date,
  current,
  recognised,
}: {
  barberId: number
  date: string
  current: AbsenceReason | null
  recognised: boolean
}) {
  const [state, action, pending] = useActionState<ReasonState, FormData>(confirmAbsenceReason, { ok: false })
  const options = ABSENCE_REASONS.filter((r) => recognised || r !== "recognised-holiday")
  const id = `reason-${barberId}-${date}`
  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="date" value={date} />
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="sr-only">
          Reason for {date}
        </label>
        <select
          id={id}
          name="reason"
          defaultValue={current ?? ""}
          required
          className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
        >
          <option value="" disabled>
            Confirm reason…
          </option>
          {options.map((r) => (
            <option key={r} value={r}>
              {ABSENCE_REASON_LABEL[r]}
            </option>
          ))}
        </select>
        <Button type="submit" size="sm" variant="outline" disabled={pending} className="h-8">
          {pending ? "Saving…" : "Confirm"}
        </Button>
      </div>
      {state.error && (
        <p role="alert" className="text-xs text-destructive">
          {state.error}
        </p>
      )}
      {state.ok && state.message && <p className="text-xs text-muted-foreground">{state.message}</p>}
    </form>
  )
}
