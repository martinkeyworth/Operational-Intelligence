"use client"

import { useActionState, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { FileText, Loader2, Lock } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { addPayslip, type PayslipFormState } from "@/app/team/payslip-actions"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import type { PayslipRow } from "@/lib/payslips"

function Field({
  name,
  label,
  type = "number",
  required,
}: {
  name: string
  label: string
  type?: string
  required?: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`ps-${name}`}>
        {label}
        {required && <span className="text-destructive"> *</span>}
      </Label>
      <Input
        id={`ps-${name}`}
        name={name}
        type={type}
        step={type === "number" ? "0.01" : undefined}
        min={type === "number" ? 0 : undefined}
        required={required}
      />
    </div>
  )
}

function AddPayslipForm({ barberId, correctable }: { barberId: number; correctable: PayslipRow[] }) {
  const router = useRouter()
  const formRef = useRef<HTMLFormElement>(null)
  const [state, action, pending] = useActionState<PayslipFormState, FormData>(addPayslip, { ok: false })

  useEffect(() => {
    if (state.ok) {
      formRef.current?.reset()
      router.refresh()
    }
  }, [state, router])

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-4 border-t border-border pt-4">
      <input type="hidden" name="barberId" value={barberId} />
      <p className="text-sm font-semibold text-foreground">Add a payslip (HR)</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field name="payDate" label="Pay date" type="date" required />
        <Field name="periodStart" label="Period start" type="date" />
        <Field name="periodEnd" label="Period end" type="date" />
        <Field name="hoursPaid" label="Hours paid" />
        <Field name="grossPay" label="Gross pay (£)" required />
        <Field name="sspPaid" label="SSP (£)" />
        <Field name="tax" label="Tax (£)" />
        <Field name="employeeNi" label="Employee NI (£)" />
        <Field name="pension" label="Pension (£)" />
        <Field name="netPay" label="Net pay (£)" required />
        <Field name="taxCode" label="Tax code" type="text" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ps-pdf">Payslip PDF (under 900 KB)</Label>
          <Input id="ps-pdf" name="pdf" type="file" accept="application/pdf" />
        </div>
        {correctable.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ps-supersedes">Corrects an earlier payslip</Label>
            <select
              id="ps-supersedes"
              name="supersedesId"
              defaultValue=""
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              <option value="">No, this is a new payslip</option>
              {correctable.map((p) => (
                <option key={p.id} value={p.id}>
                  {`${fmtDay(p.payDate)} · net ${fmtMoney(p.netPay)}`}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ps-note">Note</Label>
        <Input id="ps-note" name="note" type="text" maxLength={500} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Save payslip
        </Button>
        {state.error && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
        {state.ok && state.message && <p className="text-sm text-muted-foreground">{state.message}</p>}
      </div>
    </form>
  )
}

export function PayslipsCard({
  barberId,
  payslips,
  canAdd,
}: {
  barberId: number
  payslips: PayslipRow[]
  canAdd: boolean
}) {
  const [showAll, setShowAll] = useState(false)
  const current = payslips.filter((p) => p.supersededBy == null)
  const shown = showAll ? payslips : current

  return (
    <Card id="payslips" className="flex scroll-mt-24 flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-foreground">Payslips</h2>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3.5" aria-hidden />
          Private to you and HR. Your site manager sees your rota, not your pay.
        </p>
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payslips on your record yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {shown.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex flex-col gap-1">
                <p className="text-sm font-semibold text-foreground">
                  {`Paid ${fmtDay(p.payDate)}`}
                  {p.supersededBy != null && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {`Replaced by a correction`}
                    </span>
                  )}
                </p>
                {(p.periodStart || p.periodEnd) && (
                  <p className="text-xs text-muted-foreground">
                    {`Period ${p.periodStart ? fmtDay(p.periodStart) : "?"} to ${p.periodEnd ? fmtDay(p.periodEnd) : "?"}`}
                  </p>
                )}
                <dl className="grid grid-cols-2 gap-x-6 gap-y-0.5 text-xs sm:grid-cols-4">
                  <dt className="text-muted-foreground">Gross</dt>
                  <dd className="text-foreground">{fmtMoney(p.grossPay)}</dd>
                  {p.hoursPaid != null && (
                    <>
                      <dt className="text-muted-foreground">Hours</dt>
                      <dd className="text-foreground">{p.hoursPaid}</dd>
                    </>
                  )}
                  {p.sspPaid != null && (
                    <>
                      <dt className="text-muted-foreground">SSP</dt>
                      <dd className="text-foreground">{fmtMoney(p.sspPaid)}</dd>
                    </>
                  )}
                  {p.tax != null && (
                    <>
                      <dt className="text-muted-foreground">Tax</dt>
                      <dd className="text-foreground">{fmtMoney(p.tax)}</dd>
                    </>
                  )}
                  {p.employeeNi != null && (
                    <>
                      <dt className="text-muted-foreground">NI</dt>
                      <dd className="text-foreground">{fmtMoney(p.employeeNi)}</dd>
                    </>
                  )}
                  {p.pension != null && (
                    <>
                      <dt className="text-muted-foreground">Pension</dt>
                      <dd className="text-foreground">{fmtMoney(p.pension)}</dd>
                    </>
                  )}
                  <dt className="font-semibold text-foreground">Net</dt>
                  <dd className="font-semibold text-foreground">{fmtMoney(p.netPay)}</dd>
                </dl>
                {p.note && <p className="text-xs text-muted-foreground">{p.note}</p>}
              </div>
              {p.hasPdf && (
                <a
                  href={`/api/payslips/${p.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-foreground underline underline-offset-4"
                >
                  <FileText className="size-4" aria-hidden />
                  View PDF
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      {payslips.length > current.length && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="self-start text-xs text-muted-foreground underline underline-offset-4"
        >
          {showAll ? "Hide replaced payslips" : "Show replaced payslips"}
        </button>
      )}

      {canAdd && <AddPayslipForm barberId={barberId} correctable={current} />}
    </Card>
  )
}
