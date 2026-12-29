"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { correctEmploymentDate, type EmploymentFormState } from "@/app/people/[id]/employment-actions"
import { CORRECTION_REASON_MAX, CORRECTION_REASON_MIN, ukDateLabel } from "@/lib/people/employment-type-shared"

/** HR-only "Correct effective date" form for one employment-history entry. */
export function EmploymentDateCorrection({
  barberId,
  entryId,
  currentDate,
  writeLock,
}: {
  barberId: number
  entryId: number
  currentDate: string
  writeLock: string | null
}) {
  const [state, action, pending] = useActionState<EmploymentFormState, FormData>(correctEmploymentDate, { ok: false })
  const dateId = `correct-date-${entryId}`
  const reasonId = `correct-reason-${entryId}`

  return (
    <details className="group mt-1">
      <summary className="min-h-11 w-fit cursor-pointer list-none py-2 text-xs font-medium text-primary underline-offset-4 hover:underline">
        Correct effective date
      </summary>
      <form action={action} className="flex flex-col gap-3 rounded-md border border-border bg-background p-3">
        <input type="hidden" name="barberId" value={barberId} />
        <input type="hidden" name="entryId" value={entryId} />
        <p className="text-xs leading-relaxed text-muted-foreground">
          Currently effective from {ukDateLabel(currentDate)}. The old date, new date, your reason, your name and the time are
          recorded in the HR audit log, and this entry will show it was corrected.
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={dateId}>Corrected date</Label>
          <Input id={dateId} name="newDate" type="date" required className="h-11 sm:max-w-xs" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={reasonId}>Reason for correction</Label>
          <Textarea
            id={reasonId}
            name="reason"
            required
            minLength={CORRECTION_REASON_MIN}
            maxLength={CORRECTION_REASON_MAX}
            rows={2}
            placeholder="Who confirmed the right date, and how"
          />
        </div>
        {writeLock && <p className="text-xs leading-relaxed text-muted-foreground">{writeLock}</p>}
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
        <Button type="submit" variant="outline" disabled={pending || Boolean(writeLock)} className="min-h-11 w-full sm:w-auto sm:self-start">
          {pending ? "Saving…" : "Save correction"}
        </Button>
      </form>
    </details>
  )
}
