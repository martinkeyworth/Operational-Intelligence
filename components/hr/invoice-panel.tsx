"use client"

import Link from "next/link"
import { useActionState } from "react"
import { useRouter } from "next/navigation"
import { Download } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  recordInvoicePaymentAction,
  releaseHeldInvoiceAction,
  retryInvoiceAction,
  saveIssuerSettingsAction,
  updatePersonDebtAction,
  type InvoiceActionState,
} from "@/app/hr/invoice-actions"
import { fmtPence } from "@/lib/breach-shared"
import {
  BANK_DETAILS_MISSING,
  DEBT_STATUS_LABEL,
  dispatchStatusLabel,
  EXTERNAL_DEBT_NO_INVOICE,
  INVOICE_ESCALATION_COPY,
  INVOICE_DISPATCH_NOTE,
  INVOICE_SETTINGS_PATH,
  INVOICE_STATUS_LABEL,
  ISSUER_FIELDS,
  openDebtGaps,
  paymentReferenceCopy,
  type DebtStatus,
  type InvoiceView,
  type IssuerSettings,
  type PersonDebt,
} from "@/lib/termination-invoice-shared"

const INITIAL: InvoiceActionState = { ok: false }

function Msg({ state }: { state: InvoiceActionState }) {
  if (state.error) return <p role="alert" className="text-sm text-destructive">{state.error}</p>
  if (state.ok && state.message) return <p role="status" className="text-sm text-foreground">{state.message}</p>
  return null
}

function useInvoiceAction(fn: (p: InvoiceActionState, f: FormData) => Promise<InvoiceActionState>) {
  const router = useRouter()
  return useActionState(async (p: InvoiceActionState, f: FormData) => {
    const res = await fn(p, f)
    if (res.ok) router.refresh()
    return res
  }, INITIAL)
}

function PaymentForm({ invoice, today }: { invoice: InvoiceView; today: string }) {
  const [state, action, pending] = useInvoiceAction(recordInvoicePaymentAction)
  const id = `inv-${invoice.id}`
  return (
    <form action={action} className="flex flex-col gap-3 rounded-md border border-border p-3">
      <input type="hidden" name="invoiceId" value={invoice.id} />
      <p className="text-sm font-medium text-foreground">Record a payment</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-amt`}>Amount (£)</Label>
          <Input id={`${id}-amt`} name="amount" inputMode="decimal" required placeholder={(invoice.balancePence / 100).toFixed(2)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-on`}>Paid on</Label>
          <Input id={`${id}-on`} name="paidOn" type="date" required max={today} defaultValue={today} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-ref`}>Bank reference</Label>
          <Input id={`${id}-ref`} name="bankReference" required minLength={2} maxLength={80} defaultValue={invoice.number} />
        </div>
      </div>
      <Msg state={state} />
      <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Recording…" : "Record payment"}
      </Button>
    </form>
  )
}

function InvoiceCard({ invoice, bankComplete, canWrite, today }: { invoice: InvoiceView; bankComplete: boolean; canWrite: boolean; today: string }) {
  return (
    <article id={`invoice-${invoice.id}`} className="flex scroll-mt-24 flex-col gap-3 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">
          {invoice.number} · {INVOICE_STATUS_LABEL[invoice.status]}
          {invoice.overdue && <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">Overdue {invoice.daysOverdue}d</span>}
        </h3>
        <a href={`/api/hr/invoices/${invoice.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          <Download className="size-4" aria-hidden="true" />
          Download PDF
        </a>
      </div>
      <p className="text-sm text-muted-foreground">
        Breach {invoice.breachRef} · invoice date {invoice.invoiceDate} · due {invoice.dueDate} · raised by {invoice.createdByName}
      </p>
      {invoice.dispatchStatus && <p className="text-sm text-muted-foreground">Dispatch: {dispatchStatusLabel(invoice.dispatchStatus)}{invoice.dispatchNote ? " - " + invoice.dispatchNote : ""}}</p>}
      <ul className="flex flex-col gap-1 text-sm">
        {invoice.lines.map((l, i) => (
          <li key={i} className="flex flex-col">
            <span className="flex justify-between gap-3 text-foreground"><span>{l.label}</span><span className="tabular-nums">{fmtPence(l.pence)}</span></span>
            {l.basis && <span className="text-xs text-muted-foreground">Basis: {l.basis}</span>}
          </li>
        ))}
        <li className="flex justify-between gap-3 border-t border-border pt-1 font-semibold text-foreground"><span>Total</span><span className="tabular-nums">{fmtPence(invoice.totalPence)}</span></li>
        <li className="flex justify-between gap-3 text-foreground"><span>Paid</span><span className="tabular-nums">{fmtPence(invoice.paidPence)}</span></li>
        <li className="flex justify-between gap-3 font-semibold text-foreground"><span>Balance</span><span className="tabular-nums">{fmtPence(invoice.balancePence)}</span></li>
      </ul>
      <p className="text-sm text-foreground">{paymentReferenceCopy(invoice.number)}</p>
      {!bankComplete && <p className="text-sm font-medium text-destructive">{BANK_DETAILS_MISSING} <Link href={INVOICE_SETTINGS_PATH} className="underline">Invoice settings</Link></p>}
      {invoice.overdue && <p className="text-sm text-muted-foreground">{INVOICE_ESCALATION_COPY}</p>}
      {invoice.payments.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-foreground">Payments</p>
          <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
            {invoice.payments.map((p) => (
              <li key={p.id}>{fmtPence(p.amountPence)} on {p.paidOn} · ref {p.bankReference} · recorded by {p.recordedByName}</li>
            ))}
          </ul>
        </div>
      )}
      {canWrite && invoice.dispatchStatus === "held" && <ReleaseForm invoiceId={invoice.id} />}
      {canWrite && invoice.balancePence > 0 && <PaymentForm invoice={invoice} today={today} />}
    </article>
  )
}

function RetryForm({ routeId, breachId, barberId }: { routeId: number; breachId: number; barberId: number }) {
  const [state, action, pending] = useInvoiceAction(retryInvoiceAction)
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="routeId" value={routeId} />
      <input type="hidden" name="breachId" value={breachId} />
      <input type="hidden" name="barberId" value={barberId} />
      <p className="text-sm text-muted-foreground">This termination was issued but has no invoice yet.</p>
      <Msg state={state} />
      <Button type="submit" variant="outline" size="sm" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Raising…" : "Raise the invoice now"}
      </Button>
    </form>
  )
}

export function InvoicePanel({
  barberId,
  invoices,
  missing,
  bankComplete,
  writeBlock,
  today,
}: {
  barberId: number
  invoices: InvoiceView[]
  missing: { routeId: number; breachId: number }[]
  bankComplete: boolean
  writeBlock: string | null
  today: string
}) {
  if (invoices.length === 0 && missing.length === 0) return null
  return (
    <section id="invoices" aria-labelledby="invoices-title" className="flex scroll-mt-24 flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <h2 id="invoices-title" className="text-base font-semibold text-foreground">Termination invoices</h2>
      <p className="text-sm text-muted-foreground">Raised automatically when a self-employed termination is issued. {INVOICE_DISPATCH_NOTE}</p>
      {writeBlock && <p className="text-sm text-muted-foreground">{writeBlock}</p>}
      {invoices.map((inv) => (
        <InvoiceCard key={inv.id} invoice={inv} bankComplete={bankComplete} canWrite={!writeBlock} today={today} />
      ))}
      {!writeBlock && missing.map((m) => <RetryForm key={m.routeId} routeId={m.routeId} breachId={m.breachId} barberId={barberId} />)}
    </section>
  )
}

function DebtForm({ debt }: { debt: PersonDebt }) {
  const [state, action, pending] = useInvoiceAction(updatePersonDebtAction)
  const id = `debt-${debt.id}`
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="debtId" value={debt.id} />
      <input type="hidden" name="barberId" value={debt.barberId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-status`}>Status</Label>
          <select id={`${id}-status`} name="status" defaultValue={debt.status} className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground">
            {(Object.keys(DEBT_STATUS_LABEL) as DebtStatus[]).map((s) => (
              <option key={s} value={s}>{DEBT_STATUS_LABEL[s]}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-agency`}>Debt recovery agency</Label>
          <Input id={`${id}-agency`} name="agencyName" maxLength={120} defaultValue={debt.agencyName ?? ""} placeholder="Unknown" />
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor={`${id}-dates`}>External invoice dates</Label>
          <Input id={`${id}-dates`} name="invoiceDates" maxLength={200} defaultValue={debt.invoiceDates ?? ""} placeholder="Unknown" />
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor={`${id}-note`}>HR note</Label>
          <Textarea id={`${id}-note`} name="hrNote" maxLength={1000} defaultValue={debt.hrNote ?? ""} rows={2} />
        </div>
      </div>
      <Msg state={state} />
      <Button type="submit" variant="outline" size="sm" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save debt record"}
      </Button>
    </form>
  )
}

export function DebtsPanel({ debts, writeBlock }: { debts: PersonDebt[]; writeBlock: string | null }) {
  if (debts.length === 0) return null
  return (
    <section id="debts" aria-labelledby="debts-title" className="flex scroll-mt-24 flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <h2 id="debts-title" className="text-base font-semibold text-foreground">Debts held outside the app</h2>
      {debts.map((d) => {
        const gaps = openDebtGaps(d)
        return (
          <article key={d.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
            <p className="text-sm font-semibold text-foreground">
              {fmtPence(d.amountPence)} · {DEBT_STATUS_LABEL[d.status]}{d.raisedVia ? ` · raised via ${d.raisedVia}` : ""}
            </p>
            {d.raisedExternally && <p className="text-sm text-muted-foreground">{EXTERNAL_DEBT_NO_INVOICE}</p>}
            <p className="text-sm text-muted-foreground">Agency: {d.agencyName ?? "Unknown"} · Invoice dates: {d.invoiceDates ?? "Unknown"}</p>
            {d.hrNote && <p className="text-sm text-foreground">{d.hrNote}</p>}
            {gaps.length > 0 && (
              <ul className="flex flex-col gap-0.5 text-sm text-destructive">
                {gaps.map((g) => <li key={g}>Not known: {g}</li>)}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">Source: {d.source} · added by {d.createdByName}{d.updatedByName ? ` · last updated by ${d.updatedByName}` : ""}</p>
            {!writeBlock && <DebtForm debt={d} />}
          </article>
        )
      })}
      {writeBlock && <p className="text-sm text-muted-foreground">{writeBlock}</p>}
    </section>
  )
}

export function IssuerSettingsForm({ settings, writeBlock }: { settings: IssuerSettings; writeBlock: string | null }) {
  const [state, action, pending] = useInvoiceAction(saveIssuerSettingsAction)
  const groups = [
    { key: "company" as const, title: "Issuing company" },
    { key: "bank" as const, title: "Bank details" },
  ]
  return (
    <form action={action} className="flex flex-col gap-5">
      {groups.map((g) => (
        <fieldset key={g.key} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4" disabled={!!writeBlock}>
          <legend className="px-1 text-sm font-semibold text-foreground">{g.title}</legend>
          {g.key === "bank" && <p className="text-sm text-muted-foreground">Leave blank until confirmed. While blank, invoices say: “{BANK_DETAILS_MISSING}”</p>}
          {ISSUER_FIELDS.filter((f) => f.group === g.key).map((f) => (
            <div key={f.key} className="flex flex-col gap-1.5">
              <Label htmlFor={`iss-${f.key}`}>{f.label}</Label>
              {f.multiline ? (
                <Textarea id={`iss-${f.key}`} name={f.key} maxLength={f.max} rows={3} defaultValue={String(settings[f.key] ?? "")} />
              ) : (
                <Input id={`iss-${f.key}`} name={f.key} maxLength={f.max} defaultValue={String(settings[f.key] ?? "")} />
              )}
            </div>
          ))}
        </fieldset>
      ))}
      {writeBlock && <p className="text-sm text-muted-foreground">{writeBlock}</p>}
      <Msg state={state} />
      <Button type="submit" disabled={pending || !!writeBlock} className="w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save settings"}
      </Button>
    </form>
  )
}


function ReleaseForm({ invoiceId }: { invoiceId: number }) {
  const [state, action, pending] = useInvoiceAction(releaseHeldInvoiceAction)
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <p className="text-sm text-muted-foreground">Held for HR release — the invoice has not been sent.</p>
      <Msg state={state} />
      <Button type="submit" variant="outline" size="sm" disabled={pending} className="w-full sm:w-auto sm:self-start">{pending ? "Releasing…" : "Release and send"}</Button>
    </form>
  )
}
}
