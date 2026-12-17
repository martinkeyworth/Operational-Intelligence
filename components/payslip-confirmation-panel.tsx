"use client"

import { useActionState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import {
  confirmPayslipSide,
  remindPayslipConfirmer,
  withdrawPayslipConfirmation,
  type ConfirmActionState,
} from "@/app/payslips/confirm-actions"
import {
  basisLabel,
  canConfirm,
  canWithdraw,
  type ConfirmSide,
  type PayslipConfirmStatus,
  type SideStatus,
} from "@/lib/payslip-confirm-shared"
import { CheckCircle2, CircleAlert, Clock, MinusCircle } from "lucide-react"
import { AttestationField } from "@/components/attestation-field"

const initial: ConfirmActionState = { ok: false }

const fmtWhen = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(new Date(iso))

function Result({ state }: { state: ConfirmActionState }) {
  if (state.error) return <p role="alert" className="text-sm text-destructive">{state.error}</p>
  if (state.message) return <p role="status" className="text-sm text-emerald-800">{state.message}</p>
  return null
}

function ConfirmForm({ payslipId, side, locked }: { payslipId: number; side: ConfirmSide; locked: string | null }) {
  const [state, action, pending] = useActionState(confirmPayslipSide, initial)
  const id = `confirm-note-${side}`
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="payslipId" value={payslipId} />
      <input type="hidden" name="side" value={side} />
      <Label htmlFor={id} className="text-xs text-muted-foreground">Note (optional)</Label>
      <Textarea id={id} name="note" maxLength={500} rows={2} disabled={!!locked || pending} />
      {side === "manager" && <AttestationField disabled={!!locked || pending} />}
      <Button type="submit" disabled={!!locked || pending} className="w-full sm:w-fit">
        {pending ? "Confirming…" : side === "manager" ? "Confirm payment is correct" : "Confirm I received this pay"}
      </Button>
      <Result state={state} />
    </form>
  )
}

function WithdrawForm({ payslipId, side, locked }: { payslipId: number; side: ConfirmSide; locked: string | null }) {
  const [state, action, pending] = useActionState(withdrawPayslipConfirmation, initial)
  const id = `withdraw-reason-${side}`
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Withdraw my confirmation</summary>
      <form action={action} className="mt-2 flex flex-col gap-2">
        <input type="hidden" name="payslipId" value={payslipId} />
        <input type="hidden" name="side" value={side} />
        <Label htmlFor={id} className="text-xs text-muted-foreground">Reason (required, kept in the audit log)</Label>
        <Textarea id={id} name="reason" required minLength={5} maxLength={500} rows={2} disabled={!!locked || pending} />
        <Button type="submit" variant="outline" disabled={!!locked || pending} className="w-full sm:w-fit">
          {pending ? "Withdrawing…" : "Withdraw confirmation"}
        </Button>
        <Result state={state} />
      </form>
    </details>
  )
}

function RemindForm({ payslipId, side, locked }: { payslipId: number; side: ConfirmSide; locked: string | null }) {
  const [state, action, pending] = useActionState(remindPayslipConfirmer, initial)
  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="payslipId" value={payslipId} />
      <input type="hidden" name="side" value={side} />
      <Button type="submit" size="sm" variant="outline" disabled={!!locked || pending} className="w-full sm:w-fit">
        {pending ? "Sending…" : "Send reminder"}
      </Button>
      <Result state={state} />
    </form>
  )
}

function SideBlock({
  title,
  side,
  status,
  payslipId,
  viewerId,
  isHr,
  locked,
}: {
  title: string
  side: ConfirmSide
  status: SideStatus
  payslipId: number
  viewerId: string
  isHr: boolean
  locked: string | null
}) {
  return (
    <section aria-labelledby={`confirm-${side}`} className="flex flex-col gap-3 rounded-md border border-border p-4">
      <h3 id={`confirm-${side}`} className="text-sm font-semibold">{title}</h3>
      {status.state === "confirmed" && (
        <div className="flex flex-col gap-1 text-sm">
          <p className="flex items-center gap-2 font-medium text-emerald-800">
            <CheckCircle2 className="size-4" aria-hidden /> Confirmed by {status.byName}
          </p>
          <p className="text-muted-foreground">
            {fmtWhen(status.at)} · as {basisLabel(status.basis)}
          </p>
          {status.note && <p className="leading-relaxed text-foreground">&ldquo;{status.note}&rdquo;</p>}
        </div>
      )}
      {status.state === "pending" && (
        <p className="flex items-center gap-2 text-sm text-amber-950">
          <Clock className="size-4" aria-hidden /> Waiting for {status.confirmerUserId === viewerId ? "you" : status.confirmerName}{" "}
          <span className="text-muted-foreground">({basisLabel(status.basis)})</span>
        </p>
      )}
      {status.state === "unable" && (
        <p className="flex items-center gap-2 text-sm text-red-900">
          <CircleAlert className="size-4" aria-hidden /> Unable to confirm — {status.reason}. Flagged for HR.
        </p>
      )}
      {status.state === "not-required" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <MinusCircle className="size-4" aria-hidden /> Not required: {status.reason}
        </p>
      )}

      {canConfirm(viewerId, status) && <ConfirmForm payslipId={payslipId} side={side} locked={locked} />}
      {canWithdraw(viewerId, status) && <WithdrawForm payslipId={payslipId} side={side} locked={locked} />}
      {isHr && status.state === "pending" && status.confirmerUserId !== viewerId && (
        <RemindForm payslipId={payslipId} side={side} locked={locked} />
      )}
    </section>
  )
}

export function PayslipConfirmationPanel({
  payslipId,
  status,
  viewerId,
  isHr,
  locked,
}: {
  payslipId: number
  status: PayslipConfirmStatus | null
  viewerId: string
  isHr: boolean
  locked: string | null
}) {
  return (
    <Card id="confirmation" className="flex scroll-mt-24 flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">Payment confirmation</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          The manager confirms the payment was correct; the employee confirms they received it. Each person confirms
          for themselves only.
        </p>
      </div>
      {locked && (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          {locked}
        </p>
      )}
      {status ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <SideBlock title="Manager: payment correct" side="manager" status={status.manager} payslipId={payslipId} viewerId={viewerId} isHr={isHr} locked={locked} />
          <SideBlock title="Employee: payment received" side="individual" status={status.individual} payslipId={payslipId} viewerId={viewerId} isHr={isHr} locked={locked} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Confirmation status isn&apos;t available until the Stage 8 migration is applied.</p>
      )}
    </Card>
  )
}
