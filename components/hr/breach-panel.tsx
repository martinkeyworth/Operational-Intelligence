"use client"

import { useActionState, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  cancelBreachAction,
  confirmBreachAction,
  generateRouteAction,
  markNoticeSentAction,
  markRouteSubmittedAction,
  placeInBreachAction,
  recordBreachPaymentAction,
  recordContractTermsAction,
  recordPoliceReferenceAction,
  recordTerminationIssuedAction,
  type HrActionState,
} from "@/app/hr/breach-actions"
import { LATE_CHARGE_COPY, fmtPence, type BreachBalance } from "@/lib/breach-shared"
import { BREACH_TYPE_LABEL, ESCALATION_COPY, NO_SEND_STATEMENT, NO_SUBMIT_STATEMENT, ROUTE_LABEL } from "@/lib/breach-routes-shared"
import type { RouteView } from "@/lib/breach-routes"

export type ContractTermsSummary = { effectiveFrom: string; chargeLabel: string; sourceNote: string; recordedByName: string }

export type BreachView = {
  breachType: "fraud" | "non-fraud" | null
  chargeLabel: string | null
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

function useHrAction(fn: (p: HrActionState, f: FormData) => Promise<HrActionState>) {
  const router = useRouter()
  return useActionState(async (p: HrActionState, f: FormData) => {
    const r = await fn(p, f)
    if (r.ok) router.refresh()
    return r
  }, initial)
}

function FinalWarning({ approval, onDone }: { approval: NonNullable<HrActionState["pendingApproval"]>; onDone: () => void }) {
  const [confirmState, confirmAction, confirming] = useHrAction(confirmBreachAction)
  const [cancelState, cancelAction, cancelling] = useHrAction(cancelBreachAction)
  const done = (confirmState.ok && confirmState.message) || (cancelState.ok && cancelState.message)
  if (done)
    return (
      <div className="flex flex-col gap-2 rounded-md border border-border p-4">
        <Msg state={confirmState.ok ? confirmState : cancelState} />
        <Button type="button" variant="outline" onClick={onDone} className="w-full sm:w-auto sm:self-start">Close</Button>
      </div>
    )
  return (
    <section role="alertdialog" aria-labelledby={`fw-q`} aria-describedby={`fw-d`} className="flex flex-col gap-3 rounded-md border-2 border-destructive p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-destructive">Step 2 of 2 — final warning</p>
      <h4 id="fw-q" className="text-base font-semibold text-foreground text-balance">{approval.question}</h4>
      <p id="fw-d" className="text-sm leading-relaxed text-foreground">{approval.detail}</p>
      <Msg state={confirmState.error ? confirmState : cancelState} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <form action={confirmAction}>
          <input type="hidden" name="approval" value={approval.token} />
          <Button type="submit" name="finalDecision" value="confirm-breach" variant="destructive" disabled={confirming || cancelling} className="w-full sm:w-auto">
            {confirming ? "Initiating…" : "Yes, initiate breach & termination"}
          </Button>
        </form>
        <form action={cancelAction}>
          <input type="hidden" name="approval" value={approval.token} />
          <Button type="submit" variant="outline" disabled={confirming || cancelling} className="w-full sm:w-auto">
            {cancelling ? "Cancelling…" : "Cancel — do not proceed"}
          </Button>
        </form>
      </div>
    </section>
  )
}

function PlaceForm({ barberId, defaultPeriod, contractTerms }: { barberId: number; defaultPeriod?: string; contractTerms: ContractTermsSummary | null }) {
  const [state, action, pending] = useActionState(placeInBreachAction, initial)
  const [dismissedToken, setDismissedToken] = useState<string | null>(null)
  const router = useRouter()
  const pendingApproval = state.pendingApproval && state.pendingApproval.token !== dismissedToken ? state.pendingApproval : null
  if (pendingApproval)
    return (
      <FinalWarning
        approval={pendingApproval}
        onDone={() => {
          setDismissedToken(pendingApproval.token)
          router.refresh()
        }}
      />
    )
  const [amount, setAmount] = useState("")
  const [type, setType] = useState<"fraud" | "non-fraud" | "">("")
  const pence = Math.round(Number(amount) * 100)
  const valid = Number.isFinite(pence) && pence > 0
  const charge = valid ? Math.round(pence / 10) : 0

  return (
    <form action={action} className="flex flex-col gap-3 rounded-md border border-border p-4">
      <input type="hidden" name="barberId" value={barberId} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Breach type</legend>
        {(["fraud", "non-fraud"] as const).map((t) => (
          <label key={t} className="flex items-start gap-2 text-sm text-foreground">
            <input type="radio" name="breachType" value={t} required checked={type === t} onChange={() => setType(t)} className="mt-1" />
            <span>
              <span className="font-medium">{BREACH_TYPE_LABEL[t]}</span>
              <span className="block text-muted-foreground">
                {t === "fraud"
                  ? "Builds a police / Action Fraud report pack and an action for Luke + Cosmin to review and submit it themselves."
                  : "Builds a termination route by employment type: final pay + P45 request (employed) or termination notice + statement of monies (self-employed)."}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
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
      {type === "fraud" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`bank-${barberId}`}>Bank evidence references (optional)</Label>
          <Textarea id={`bank-${barberId}`} name="bankEvidence" maxLength={1000} rows={2} placeholder="e.g. statement dates, transaction references" />
        </div>
      )}
      {valid &&
        (contractTerms ? (
          <p className="text-sm text-foreground">
            Charge will be set from this person&apos;s recorded contract terms: <span className="font-medium">{contractTerms.chargeLabel}</span>.
          </p>
        ) : (
          <dl className="grid grid-cols-3 gap-2 text-sm">
            <div><dt className="text-muted-foreground">Amount owing</dt><dd className="font-medium">{fmtPence(pence)}</dd></div>
            <div><dt className="text-muted-foreground">Charge (app default, {LATE_CHARGE_COPY})</dt><dd className="font-medium">{fmtPence(charge)}</dd></div>
            <div><dt className="text-muted-foreground">Total outstanding</dt><dd className="font-medium">{fmtPence(pence + charge)}</dd></div>
          </dl>
        ))}
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" name="confirm" required className="mt-1" />
        <span>Step 1 of 2: I approve placing this person in breach of contract. Nothing is created until the final warning is confirmed. Nothing is emailed, sent or submitted.</span>
      </label>
      {state.error && <Msg state={state} />}
      <Button type="submit" variant="destructive" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Checking…" : "Approve — continue to final warning"}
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

function RouteHidden({ barberId, routeId }: { barberId: number; routeId: number }) {
  return (
    <>
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="routeId" value={routeId} />
    </>
  )
}

function RouteSteps({ barberId, route }: { barberId: number; route: RouteView }) {
  const [subState, subAction, subPending] = useHrAction(markRouteSubmittedAction)
  const [refState, refAction, refPending] = useHrAction(recordPoliceReferenceAction)
  const [issState, issAction, issPending] = useHrAction(recordTerminationIssuedAction)
  if (route.route === "police" && route.status === "pack-ready")
    return (
      <form action={subAction} className="flex flex-col gap-2">
        <RouteHidden barberId={barberId} routeId={route.id} />
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" name="confirm" required className="mt-1" />
          <span>I have submitted this report myself on the police / Action Fraud site.</span>
        </label>
        <Msg state={subState} />
        <Button type="submit" variant="outline" size="sm" disabled={subPending} className="w-full sm:w-auto sm:self-start">Mark as submitted</Button>
      </form>
    )
  if (route.route === "police" && route.status === "submitted")
    return (
      <form action={refAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <RouteHidden barberId={barberId} routeId={route.id} />
        <div className="flex flex-1 flex-col gap-1">
          <Label htmlFor={`ref-${route.id}`} className="text-xs">Police / Action Fraud reference number</Label>
          <Input id={`ref-${route.id}`} name="reference" required maxLength={60} />
        </div>
        <Button type="submit" variant="outline" size="sm" disabled={refPending}>Record reference</Button>
        <Msg state={refState} />
      </form>
    )
  if (route.route !== "police" && route.status === "drafted")
    return (
      <form action={issAction} className="flex flex-col gap-2">
        <RouteHidden barberId={barberId} routeId={route.id} />
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`nd-${route.id}`} className="text-xs">Date HR issued it</Label>
            <Input id={`nd-${route.id}`} name="noticeDate" type="date" required />
          </div>
          {route.route === "termination-employed" && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`td-${route.id}`} className="text-xs">Termination date (defaults to issue date)</Label>
              <Input id={`td-${route.id}`} name="terminationDate" type="date" />
            </div>
          )}
        </div>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" name="confirm" required className="mt-1" />
          <span>HR issued these documents themselves. The app did not send them.</span>
        </label>
        <Msg state={issState} />
        <Button type="submit" variant="outline" size="sm" disabled={issPending} className="w-full sm:w-auto sm:self-start">Record as issued</Button>
      </form>
    )
  return null
}

function RouteBlock({ barberId, route, canAct }: { barberId: number; route: RouteView; canAct: boolean }) {
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-foreground">{ROUTE_LABEL[route.route]}</p>
        <span className="text-xs text-muted-foreground">Status: {route.statusLabel}</span>
      </div>
      <ol aria-label="Route progress" className="flex flex-wrap gap-1.5 text-xs">
        {route.flow.map((s) => (
          <li key={s.status} className={`rounded border px-2 py-0.5 ${s.done ? "border-foreground text-foreground" : "border-border text-muted-foreground"}`}>
            {s.label}
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        {route.route === "police" ? NO_SUBMIT_STATEMENT : NO_SEND_STATEMENT} {ESCALATION_COPY} Actions:{" "}
        {route.actionIds.map((id) => `#${id}`).join(", ") || "none yet"}
      </p>
      {route.policeReference && <p className="text-sm text-foreground">Reference: <span className="font-medium">{route.policeReference}</span></p>}
      {route.issuedAt && (
        <p className="text-xs text-muted-foreground">
          Issued by {route.issuedByName} {route.noticeDate ? `on ${route.noticeDate}` : ""}
          {route.terminationDate ? ` · termination date ${route.terminationDate}` : ""}
        </p>
      )}
      {route.gaps.length > 0 && (
        <div className="text-xs text-foreground">
          <p className="font-medium">Missing from the app — add by hand:</p>
          <ul className="list-disc pl-4">{route.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
        </div>
      )}
      {(route.issuedText ? [{ title: "Issued documents (final dates)", text: route.issuedText }] : route.documents).map((d) => (
        <details key={d.title}>
          <summary className="cursor-pointer text-xs text-foreground underline-offset-4 hover:underline">{d.title}</summary>
          <pre className="mt-2 whitespace-pre-wrap rounded bg-background p-3 font-sans text-xs leading-relaxed text-foreground">{d.text}</pre>
        </details>
      ))}
      {canAct && <RouteSteps barberId={barberId} route={route} />}
    </div>
  )
}

function GenerateRouteForm({ barberId, breachId }: { barberId: number; breachId: number }) {
  const [state, action, pending] = useHrAction(generateRouteAction)
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="breachId" value={breachId} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>Generate route</Button>
      <Msg state={state} />
    </form>
  )
}

function ContractTermsForm({ barberId }: { barberId: number }) {
  const [state, action, pending] = useHrAction(recordContractTermsAction)
  const [basis, setBasis] = useState("none")
  return (
    <form action={action} className="flex flex-col gap-3 rounded-md border border-border p-4">
      <input type="hidden" name="barberId" value={barberId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`ctf-${barberId}`}>Applies from</Label>
          <Input id={`ctf-${barberId}`} name="effectiveFrom" type="date" required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`ctn-${barberId}`}>Notice period (days, optional)</Label>
          <Input id={`ctn-${barberId}`} name="noticePeriodDays" inputMode="numeric" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`ctb-${barberId}`}>Late charge / interest basis</Label>
          <select id={`ctb-${barberId}`} name="interestBasis" value={basis} onChange={(e) => setBasis(e.target.value)} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
            <option value="none">Not stated (app default 10%)</option>
            <option value="fixed-percent">Fixed % of amount owing</option>
            <option value="annual-over-base">% a year over a base rate</option>
          </select>
        </div>
        {basis !== "none" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`ctp-${barberId}`}>{basis === "fixed-percent" ? "Percent of amount owing" : "Percent a year over base"}</Label>
            <Input id={`ctp-${barberId}`} name="interestPercent" inputMode="decimal" required />
          </div>
        )}
        {basis === "annual-over-base" && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`ctl-${barberId}`}>Base rate name</Label>
              <Input id={`ctl-${barberId}`} name="baseRateLabel" required placeholder="e.g. Lloyds Bank base rate" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`ctr-${barberId}`}>Base rate in force (%)</Label>
              <Input id={`ctr-${barberId}`} name="baseRatePercent" inputMode="decimal" required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`cta-${barberId}`}>Interest starts after (days)</Label>
              <Input id={`cta-${barberId}`} name="interestAfterDays" inputMode="numeric" required />
            </div>
          </>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`ctt-${barberId}`}>Termination clause (wording as on the contract, optional)</Label>
        <Textarea id={`ctt-${barberId}`} name="terminationClause" maxLength={2000} rows={2} />
      </div>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" name="immediateTerminationUnpaidFees" className="mt-1" />
        <span>The contract allows immediate termination for unpaid fees.</span>
      </label>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`ctd-${barberId}`}>Deductions clause (optional)</Label>
        <Textarea id={`ctd-${barberId}`} name="deductionsClause" maxLength={2000} rows={2} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`cts-${barberId}`}>Source (contract, clause numbers)</Label>
        <Input id={`cts-${barberId}`} name="sourceNote" required minLength={5} maxLength={500} />
      </div>
      <Msg state={state} />
      <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto sm:self-start">Save contract terms</Button>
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
  routes = {},
  contractTerms = null,
  invoicesByBreach = {},
}: {
  invoicesByBreach?: Record<number, { id: number; number: string; statusLabel: string; balancePence: number }>
  barberId: number
  personName: string
  breaches: BreachView[]
  creditPence: number
  outstandingPence: number
  canPlace: boolean
  writeBlock: string | null
  routes?: Record<number, RouteView>
  contractTerms?: ContractTermsSummary | null
}) {
  const [termsOpen, setTermsOpen] = useState(false)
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
        Use when pay or RTB was confirmed as due but not paid over. Late charge uses this person&apos;s recorded contract terms, else the app default ({LATE_CHARGE_COPY}). A breach clears only when its balance reaches £0.
      </p>
      {canPlace && writeBlock && <p className="text-sm text-muted-foreground">{writeBlock}</p>}
      {open && canPlace && !writeBlock && <PlaceForm barberId={barberId} contractTerms={contractTerms} />}

      <div className="flex flex-col gap-2 rounded-md border border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-foreground">
            Contract terms:{" "}
            {contractTerms ? (
              <span>
                {contractTerms.chargeLabel} · from {contractTerms.effectiveFrom} · {contractTerms.sourceNote} (recorded by {contractTerms.recordedByName})
              </span>
            ) : (
              <span className="text-muted-foreground">none recorded — app default applies</span>
            )}
          </p>
          {canPlace && !writeBlock && (
            <Button variant="ghost" size="sm" onClick={() => setTermsOpen((o) => !o)} aria-expanded={termsOpen}>
              {termsOpen ? "Cancel" : "Record contract terms"}
            </Button>
          )}
        </div>
        {termsOpen && canPlace && !writeBlock && <ContractTermsForm barberId={barberId} />}
      </div>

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
                  {b.noticeRef} · {b.breachType ? BREACH_TYPE_LABEL[b.breachType] : "Type not set"} · {b.relatesTo === "rtb" ? "RTB" : "Pay"} · {b.periodLabel}
                </p>
                <span className="rounded border border-border px-2 py-0.5 text-xs text-foreground">
                  {b.balance.cleared ? `Cleared${b.balance.clearedOn ? ` ${b.balance.clearedOn}` : ""}` : "Open"}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
                <div><dt className="text-muted-foreground">Amount owing</dt><dd>{fmtPence(b.balance.amountOwingPence)}</dd></div>
                <div><dt className="text-muted-foreground">Charge ({b.chargeLabel ?? LATE_CHARGE_COPY})</dt><dd>{fmtPence(b.balance.chargePence)}</dd></div>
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
              {routes[b.id] ? (
                <RouteBlock barberId={barberId} route={routes[b.id]} canAct={canPlace && !writeBlock} />
              ) : (
                b.breachType && canPlace && !writeBlock && <GenerateRouteForm barberId={barberId} breachId={b.id} />
              )}
              {invoicesByBreach[b.id] && (
                <p className="text-sm text-foreground">
                  Invoice{" "}
                  <a href={`#invoice-${invoicesByBreach[b.id].id}`} className="font-medium underline underline-offset-4">
                    {invoicesByBreach[b.id].number}
                  </a>{" "}
                  · {invoicesByBreach[b.id].statusLabel} · balance {fmtPence(invoicesByBreach[b.id].balancePence)}
                </p>
              )}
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
