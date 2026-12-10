"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { confirmCashReceived, disputeCashPayment } from "@/app/team/hr-actions"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"

export type CashReceipt = {
  id: number
  amount: number
  paidOn: string
  weekEnding: string
  receiptNumber: string | null
  handedOverByName: string | null
  receivedAt: string | null
  disputedAt: string | null
  disputeReason: string | null
}

export function CashReceiptItem({ receipt }: { receipt: CashReceipt }) {
  const router = useRouter()
  const [disputing, setDisputing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function run(action: (fd: FormData) => Promise<{ ok: true } | { ok: false; error: string }>, fd: FormData) {
    setError(null)
    startTransition(async () => {
      const res = await action(fd)
      if (res.ok) router.refresh()
      else setError(res.error)
    })
  }

  const waiting = !receipt.receivedAt && !receipt.disputedAt

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-lg font-semibold text-foreground">{fmtMoney(receipt.amount)}</p>
        <p className="font-mono text-xs text-muted-foreground">{receipt.receiptNumber}</p>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Paid {fmtDay(receipt.paidOn)} for the week ending {fmtDay(receipt.weekEnding)}
        {receipt.handedOverByName ? ` · handed over by ${receipt.handedOverByName}` : ""}
      </p>

      {receipt.receivedAt && (
        <p className="flex items-center gap-2 text-sm font-medium text-foreground">
          <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />
          You confirmed you received this on {fmtDay(receipt.receivedAt.slice(0, 10))}
        </p>
      )}
      {receipt.disputedAt && (
        <p className="text-sm leading-relaxed text-destructive">
          You reported a problem: {receipt.disputeReason}. HR has been told.
        </p>
      )}

      {waiting && !disputing && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <form action={(fd) => run(confirmCashReceived, fd)}>
            <input type="hidden" name="paymentId" value={receipt.id} />
            <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto">
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "I received exactly this"}
            </Button>
          </form>
          <Button type="button" variant="outline" onClick={() => setDisputing(true)} className="h-11 w-full sm:w-auto">
            Something&apos;s wrong
          </Button>
        </div>
      )}

      {waiting && disputing && (
        <form action={(fd) => run(disputeCashPayment, fd)} className="flex flex-col gap-2">
          <input type="hidden" name="paymentId" value={receipt.id} />
          <Label htmlFor={`dispute-${receipt.id}`} className="text-sm">
            What&apos;s wrong?
          </Label>
          <Textarea
            id={`dispute-${receipt.id}`}
            name="reason"
            required
            minLength={5}
            maxLength={500}
            rows={3}
            placeholder="e.g. I was given £380, not £412.50"
            className="text-base"
          />
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" variant="destructive" disabled={pending} className="h-11 w-full sm:w-auto">
              Report to HR
            </Button>
            <Button type="button" variant="ghost" onClick={() => setDisputing(false)} className="h-11 w-full sm:w-auto">
              Cancel
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}
