"use client"

import { useActionState, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  markNoticeSentAction,
  placeInBreachAction,
  recordBreachPaymentAction,
  type HrActionState,
} from "@/app/hr/breach-actions"
import { LATE_CHARGE_COPY, fmtPence, type BreachBalance } from "@/lib/breach-shared"

export type BreachView = {
  id: number
  relatesTo: "pay" | "rtb"
  periodLabel: string
  reason: string
  noticeRef: string
  noticeText: string
  placedByName: string
  placedAt: string
  noticeSentAt: string | null
  balance: BreachBalance
  payments: { id: number; amountPence: number; paidOn: string; note: string | null; recordedByName: string }[]
}

const initial: HrActionState = { ok: false }

function Msg({ state }: { state: HrActionState }) {
  if (state.error) return <p role="alert" className="text-sm text-destructive">{state.error}</p>
  if (state.ok && state.message) return <p role="status" className="text-sm text-foreground">{state.message}</p>
  return null
}

function PlaceForm({ barberId, defaultPeriod }: { barberId: number; defaultPeriod?: string }) {
  const router = useRouter()
  const [state, action, pending] = useActionState(async (p: HrActionState, f: FormData) => {
    const r = await placeInBreachAction(p, f)
    if (r.ok) router.refresh()
    return r
  }, initial)
  const [amount, setAmount] = useState("")
  const pence = Math.round(Number(amount) * 100)
  const valid = Number.isFinite(pence) && pence > 0
  const charge = valid ? Math.round(pence / 10) : 0

  return (
    <form action={action} className="flex flex-col gap-3 rounded-md border border-border p-4">
      <input type="hidden" name="barberId" value={barberId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`amt-${barberId}`}>Amount owing (£)</Label>
          <Input id={`amt-${barberId}`} name="amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`rel-${barberId}`}>Relates to</Label>
          <select id={`rel-${barberId}`} name="relatesTo" required className="h-9 rounded-md border border-input bg-background px-3 text-sm">
            <option value="pay">Pay</option>
            <option value="rtb">RTB</option>
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`per-${barberId}`}>Week / period</Label>
          <Input id={`per-${barberId}`} name="periodLabel" required defaultValue={defaultPeriod} placeholder="e.g. Week ending 12 Dec 2026" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`we-${barberId}`}>Week ending (optional)</Label>
          <Input id={`we-${barberId}`} name="weekEnding" type="date" />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`rsn-${barberId}`}>Reason / evidence</Label>
        <Textarea id={`rsn-${barberId}`} name="reason" required minLength={10} maxLength={1000} rows={3} />
      </div>
      {valid && (
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div><dt className="text-muted-foreground">Amount owing</dt><dd className="font-medium">{fmtPence(pence)}</dd></div>
          <div><dt className="text-muted-foreground">Charge ({LATE_CHARGE_COPY})</dt><dd className="font-medium">{fmtPence(charge)}</dd></div>
          <div><dt className="text-muted-foreground">Total outstanding</dt><dd className="font-medium">{fmtPence(pence + charge)}</dd></div>
        </dl>
      )}
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" name="confirm" required className="mt-1" />
        <span>Place this person in breach of contract. A notice is generated and stored in the app; it is not emailed.</span>
      </label>
      <Msg state={state} />
      <Button type="submit" variant="destructive" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Place in breach"}
      </Button>
    </form>
  )
}

function PaymentForm({ barberId, breachId }: { barberId: number; breachId: number }) {
  const router = useRouter()
  const [state, action, pending] = useActionState(async (p: HrActionState, f: FormData) => {
    const r = await recordBreachPaymentAction(p, f)
    if (r.ok) router.refresh()
    return r
  }, initial)
  return (
    <form action={action} className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="breachId" value={breachId} />
      <div className="flex flex-col gap-1">
        <Label htmlFor={`pa-${breachId}`} className="text-xs">Amount paid (£)</Label>
        <Input id={`pa-${breachId}`} name="amount" inputMode="decimal" required className="sm:w-32" />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`pd-${breachId}`} className="text-xs">Paid on</Label>
        <Input id={`pd-${breachId}`} name="paidOn" type="date" required />
      </div>
      <div className="flex flex-1 flex-col gap-1">
        <Label htmlFor={`pn-${breachId}`} className="text-xs">Note</Label>
        <Input id={`pn-${breachId}`} name="note" maxLength={500} />
      </div>
      <Button type="submit" variant="outline" disabled={pending}>Record payment</Button>
      <Msg state={state} />
    </form>
  )
}

function NoticeSentForm({ barberId, breachId }: { barberId: number; breachId: number }) {
  const router = useRouter()
  const [state, action, pending] = useActionState(async (p: HrActionState, f: FormData) => {
    const r = await markNoticeSentAction(p, f)
    if (r.ok) router.refresh()
    return r
  }, initial)
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="breachId" value={breachId} />
      <Button type="submit" variant="ghost" size="sm" disabled={pending}>Mark notice as sent by HR</Button>
      <Msg state={state} />
    </form>
  )
}

export function BreachPanel({
  barberId,
  personName,
  breaches,
  creditPence,
  outstandingPence,
  canPlace,
  writeBlock,
}: {
  barberId: number
  personName: string
  breaches: BreachView[]
  creditPence: number
  outstandingPence: number
  canPlace: boolean
  writeBlock: string | null
}) {
  const [open, setOpen] = useState(false)
  return (
    <section id="breach" aria-labelledby="breach-title" className="flex scroll-mt-24 flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="breach-title" className="text-base font-semibold text-foreground">Breach of contract</h2>
        {canPlace && !writeBlock && (
          <Button variant="outline" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Cancel" : `Place ${personName} in breach`}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Use when pay or RTB was confirmed as due but not paid over. Late payment charge = {LATE_CHARGE_COPY}. A breach clears only when its balance reaches £0.
      </p>
      {canPlace && writeBlock && <p className="text-sm text-muted-foreground">{writeBlock}</p>}
      {open && canPlace && !writeBlock && <PlaceForm barberId={barberId} />}

      <p className="text-sm text-foreground">
        Outstanding {fmtPence(outstandingPence)}
        {creditPence > 0 ? ` · Credit carried ${fmtPence(creditPence)}` : ""}
      </p>
      {breaches.length === 0 ? (
        <p className="text-sm text-muted-foreground">No breaches recorded.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {breaches.map((b) => (
            <li key={b.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-medium text-foreground">
                  {b.noticeRef} · {b.relatesTo === "rtb" ? "RTB" : "Pay"} · {b.periodLabel}
                </p>
                <span className="rounded border border-border px-2 py-0.5 text-xs text-foreground">
                  {b.balance.cleared ? `Cleared${b.balance.clearedOn ? ` ${b.balance.clearedOn}` : ""}` : "Open"}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
                <div><dt className="text-muted-foreground">Amount owing</dt><dd>{fmtPence(b.balance.amountOwingPence)}</dd></div>
                <div><dt className="text-muted-foreground">Charge (10% of amount owing)</dt><dd>{fmtPence(b.balance.chargePence)}</dd></div>
                <div><dt className="text-muted-foreground">Total</dt><dd>{fmtPence(b.balance.totalPence)}</dd></div>
                <div><dt className="text-muted-foreground">Paid</dt><dd>{fmtPence(b.balance.paidPence)}</dd></div>
                <div><dt className="text-muted-foreground">Balance</dt><dd className="font-medium">{fmtPence(b.balance.balancePence)}</dd></div>
              </dl>
              <p className="text-xs text-muted-foreground">
                Placed by {b.placedByName} on {b.placedAt.slice(0, 10)} · {b.reason} · Notice{" "}
                {b.noticeSentAt ? `recorded as sent by HR ${b.noticeSentAt.slice(0, 10)}` : "stored, not sent"}
              </p>
              {b.balance.allocations.length > 0 && (
                <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                  {b.balance.allocations.map((a, i) => {
                    const pay = breaches.flatMap((x) => x.payments).find((p) => p.id === a.paymentId)
                    return (
                      <li key={`${a.paymentId}-${i}`}>
                        {fmtPence(a.amountPence)} from payment of {pay?.paidOn ?? `#${a.paymentId}`}
                        {a.viaCredit ? " (carried credit)" : ""}
                      </li>
                    )
                  })}
                </ul>
              )}
              <details>
                <summary className="cursor-pointer text-xs text-foreground underline-offset-4 hover:underline">View stored notice</summary>
                <pre className="mt-2 whitespace-pre-wrap rounded bg-muted p-3 font-sans text-xs leading-relaxed text-foreground">{b.noticeText}</pre>
              </details>
              {canPlace && !writeBlock && (
                <div className="flex flex-col gap-2">
                  {!b.balance.cleared && <PaymentForm barberId={barberId} breachId={b.id} />}
                  {!b.noticeSentAt && <NoticeSentForm barberId={barberId} breachId={b.id} />}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
