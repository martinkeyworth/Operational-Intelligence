"use client"

import { useActionState, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { recordPayslipExceptionAction, type HrActionState } from "@/app/hr/breach-actions"
import { EXCEPTION_LABEL, EXCEPTION_REASON_MAX, EXCEPTION_REASON_MIN } from "@/lib/confirmation-exception-shared"

const initial: HrActionState = { ok: false }

export function PayslipExceptionForm({ payslipId, writeBlock }: { payslipId: number; writeBlock: string | null }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [state, action, pending] = useActionState(async (p: HrActionState, f: FormData) => {
    const r = await recordPayslipExceptionAction(p, f)
    if (r.ok) {
      setOpen(false)
      router.refresh()
    }
    return r
  }, initial)

  return (
    <section aria-labelledby="exc-title" className="flex flex-col gap-3 rounded-lg border border-dashed border-border bg-card p-4">
      <h2 id="exc-title" className="text-base font-semibold text-foreground">HR confirmation exception</h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Records &ldquo;{EXCEPTION_LABEL}&rdquo;. It is not the individual confirming, is never shown as their signature,
        and is counted separately from individual confirmations. Only for overdue payslips.
      </p>
      {writeBlock ? (
        <p className="text-sm text-muted-foreground">{writeBlock}</p>
      ) : open ? (
        <form action={action} className="flex flex-col gap-3">
          <input type="hidden" name="payslipId" value={payslipId} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`exc-${payslipId}`}>Reason</Label>
            <Textarea
              id={`exc-${payslipId}`}
              name="reason"
              required
              minLength={EXCEPTION_REASON_MIN}
              maxLength={EXCEPTION_REASON_MAX}
              rows={3}
              placeholder="e.g. Leaver uncontactable; verified against payslip record"
            />
          </div>
          {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" variant="outline" disabled={pending}>{pending ? "Saving…" : "Record exception"}</Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <>
          {state.ok && state.message && <p role="status" className="text-sm text-foreground">{state.message}</p>}
          <Button variant="outline" size="sm" className="w-full sm:w-auto sm:self-start" onClick={() => setOpen(true)}>
            Record HR exception
          </Button>
        </>
      )}
    </section>
  )
}
