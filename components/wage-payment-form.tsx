"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { recalculateWage, recordWagePayment, removeWagePayment } from "@/app/admin/wages/actions"
import { fmtMoney } from "@/lib/pay-shared"
import { PAYMENT_CORRECTION_WINDOW_MS, type WageView } from "@/lib/wages-shared"

type Result = { ok: true } | { ok: false; error: string }

export function WagePaymentForm({ wage, today }: { wage: WageView; today: string }) {
  const router = useRouter()
  const [method, setMethod] = useState<"bank" | "cash">("bank")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const id = wage.id

  function run(action: (fd: FormData) => Promise<Result>, fd: FormData) {
    setError(null)
    startTransition(async () => {
      const res = await action(fd)
      if (res.ok) router.refresh()
      else setError(res.error)
    })
  }

  const removable = wage.payments.filter(
    (p) => Date.now() - new Date(p.createdAt).getTime() < PAYMENT_CORRECTION_WINDOW_MS,
  )
  const owed = wage.balance != null && wage.balance > 0.004

  return (
    <div className="flex flex-col gap-3">
      {wage.hoursConfirmed && (wage.status === "unpriced" || wage.issues.length > 0) && (
        <form action={(fd) => run(recalculateWage, fd)}>
          <input type="hidden" name="wageRecordId" value={id} />
          <Button type="submit" variant="outline" size="sm" disabled={pending} className="h-10 w-full sm:w-auto">
            Recalculate after fixing
          </Button>
        </form>
      )}

      {owed && wage.hoursConfirmed && (
        <form action={(fd) => run(recordWagePayment, fd)} className="flex flex-col gap-3 border-t border-border pt-3">
          <input type="hidden" name="wageRecordId" value={id} />
          <input type="hidden" name="method" value={method} />
          <fieldset className="flex gap-2">
            <legend className="sr-only">Payment method</legend>
            {(["bank", "cash"] as const).map((m) => (
              <Button
                key={m}
                type="button"
                variant={method === m ? "default" : "outline"}
                size="sm"
                aria-pressed={method === m}
                onClick={() => setMethod(m)}
                className="h-10 flex-1 sm:flex-none"
              >
                {m === "bank" ? "Bank transfer" : "Cash"}
              </Button>
            ))}
          </fieldset>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`amount-${id}`} className="text-xs text-muted-foreground">
                Amount (£)
              </Label>
              <Input
                id={`amount-${id}`}
                name="amount"
                inputMode="decimal"
                required
                defaultValue={wage.balance?.toFixed(2)}
                className="h-11 text-base"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`paid-${id}`} className="text-xs text-muted-foreground">
                Paid on
              </Label>
              <Input id={`paid-${id}`} name="paidOn" type="date" required max={today} defaultValue={today} className="h-11 text-base" />
            </div>
            {method === "bank" && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`ref-${id}`} className="text-xs text-muted-foreground">
                  Bank reference
                </Label>
                <Input id={`ref-${id}`} name="bankReference" required maxLength={80} className="h-11 text-base" />
              </div>
            )}
          </div>
          {method === "cash" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`wallet-${id}`} className="text-xs text-muted-foreground">
                  Safe wallet it came from
                </Label>
                <Input id={`wallet-${id}`} name="safeWalletRef" required maxLength={60} placeholder="e.g. Cavendish wallet 2" className="h-11 text-base" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`handed-${id}`} className="text-xs text-muted-foreground">
                  Handed over by
                </Label>
                <Input id={`handed-${id}`} name="handedOverByName" required maxLength={80} className="h-11 text-base" />
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground sm:col-span-2">
                A receipt number is created and emailed to the apprentice, who confirms in the app that they received it.
              </p>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`note-${id}`} className="text-xs text-muted-foreground">
              Note (optional)
            </Label>
            <Input id={`note-${id}`} name="note" maxLength={300} className="h-11 text-base" />
          </div>
          <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto sm:self-start">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Record payment"}
          </Button>
        </form>
      )}

      {removable.length > 0 && (
        <ul className="flex flex-col gap-1">
          {removable.map((p) => (
            <li key={p.id}>
              <form action={(fd) => run(removeWagePayment, fd)} className="flex items-center justify-between gap-2">
                <input type="hidden" name="paymentId" value={p.id} />
                <span className="text-xs text-muted-foreground">
                  Recorded {fmtMoney(p.amount)} by {p.recordedByName} — wrong?
                </span>
                <Button type="submit" variant="ghost" size="sm" disabled={pending} className="h-9 text-destructive">
                  Remove
                </Button>
              </form>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
