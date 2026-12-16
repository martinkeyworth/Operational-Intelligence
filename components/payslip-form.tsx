"use client"

import { useActionState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { deletePayslip, savePayslip, type PayslipFormState } from "@/app/admin/payslips/actions"
import type { PayslipRow } from "@/lib/payslips"

type Person = { id: number; name: string; site: string | null; active: boolean }

const NUM_FIELDS: { name: string; label: string; key: keyof PayslipRow; step?: string }[] = [
  { name: "hours", label: "Hours", key: "hours" },
  { name: "basic_hours", label: "Basic hours", key: "basicHours" },
  { name: "rate", label: "Rate (£/h)", key: "rate" },
  { name: "gross_pay", label: "Gross pay (£)", key: "grossPay" },
  { name: "income_tax", label: "Income tax (£)", key: "tax" },
  { name: "national_insurance", label: "National Insurance (£)", key: "employeeNi" },
  { name: "ssp", label: "SSP (£)", key: "ssp" },
  { name: "ssp_ytd", label: "SSP year to date (£)", key: "sspYtd" },
  { name: "pension_employee", label: "Pension (£)", key: "pension" },
  { name: "pension_employee_ytd", label: "Pension year to date (£)", key: "pensionYtd" },
  { name: "total_deductions", label: "Total deductions (£)", key: "totalDeductions" },
  { name: "net_pay", label: "Net pay (£)", key: "netPay" },
]
const REQUIRED = new Set(["gross_pay", "net_pay"])

function Field({ id, label, required, ...rest }: React.ComponentProps<typeof Input> & { label: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        {label}
        {required && <span className="text-destructive"> *</span>}
      </Label>
      <Input id={id} required={required} {...rest} />
    </div>
  )
}

export function PayslipForm({
  people,
  payslip,
  defaultBarberId,
  locked,
}: {
  people: Person[]
  payslip?: PayslipRow
  defaultBarberId?: number
  locked: string | null
}) {
  const router = useRouter()
  const formRef = useRef<HTMLFormElement>(null)
  const [state, action, pending] = useActionState<PayslipFormState, FormData>(savePayslip, {})
  const editing = !!payslip
  const p = editing ? `edit-${payslip.id}` : "add"

  useEffect(() => {
    if (!state.ok) return
    if (!editing) formRef.current?.reset()
    router.refresh()
  }, [state, editing, router])

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-4">
      {editing && <input type="hidden" name="id" value={payslip.id} />}
      <fieldset disabled={!!locked || pending} className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor={`${p}-person`}>
              Employee<span className="text-destructive"> *</span>
            </Label>
            <select
              id={`${p}-person`}
              name="barberId"
              required
              defaultValue={payslip?.barberId ?? defaultBarberId ?? ""}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              <option value="" disabled>
                Choose a person
              </option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {`${person.name}${person.site ? ` · ${person.site}` : ""}${person.active ? "" : " (inactive)"}`}
                </option>
              ))}
            </select>
          </div>
          <Field id={`${p}-year`} name="tax_year" label="Tax year" placeholder="2025-26" required defaultValue={payslip?.taxYear ?? ""} pattern="\d{4}-\d{2}" />
          <Field id={`${p}-week`} name="tax_week" label="Tax week" type="number" min={1} max={53} required defaultValue={payslip?.taxWeek ?? ""} />
          <Field id={`${p}-date`} name="pay_date" label="Pay date" type="date" required defaultValue={payslip?.payDate ?? ""} />
          <Field id={`${p}-method`} name="pay_method" label="Pay method" placeholder="BACS" defaultValue={payslip?.payMethod ?? ""} maxLength={40} />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {NUM_FIELDS.map((f) => {
            const v = payslip?.[f.key]
            return (
              <Field
                key={f.name}
                id={`${p}-${f.name}`}
                name={f.name}
                label={f.label}
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                required={REQUIRED.has(f.name)}
                defaultValue={typeof v === "number" ? v.toFixed(2) : ""}
              />
            )
          })}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${p}-pdf`}>{editing && payslip.hasPdf ? "Replace PDF" : "Payslip PDF"} (up to 3 MB)</Label>
            <Input id={`${p}-pdf`} name="pdf" type="file" accept="application/pdf" />
            {editing && payslip.hasPdf && (
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" name="removePdf" className="size-4 accent-primary" />
                Remove the current PDF ({payslip.pdfName})
              </label>
            )}
          </div>
          <Field id={`${p}-note`} name="note" label="Note" maxLength={500} defaultValue={payslip?.note ?? ""} />
        </div>
      </fieldset>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="submit" disabled={!!locked || pending} className="w-full sm:w-auto">
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {editing ? "Save changes" : "Add payslip"}
        </Button>
        {locked && <p className="text-sm text-muted-foreground">{locked}</p>}
        {state.error && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
        {state.ok && (
          <p role="status" className="text-sm text-muted-foreground">
            {editing ? "Saved." : "Payslip added."}
            {state.warnings?.length ? ` Check: ${state.warnings.join("; ")}` : ""}
          </p>
        )}
      </div>
    </form>
  )
}

export function DeletePayslipForm({ id, locked }: { id: number; locked: string | null }) {
  const router = useRouter()
  const [state, action, pending] = useActionState<PayslipFormState, FormData>(deletePayslip, {})
  useEffect(() => {
    if (state.ok) router.push("/admin/payslips")
  }, [state, router])
  return (
    <form action={action} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-1 flex-col gap-1.5">
        <Label htmlFor={`del-${id}`}>Reason for deleting</Label>
        <Input id={`del-${id}`} name="reason" required maxLength={300} disabled={!!locked} placeholder="e.g. loaded against the wrong person" />
      </div>
      <Button type="submit" variant="destructive" disabled={!!locked || pending} className="w-full sm:w-auto">
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
        Delete payslip
      </Button>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
    </form>
  )
}
