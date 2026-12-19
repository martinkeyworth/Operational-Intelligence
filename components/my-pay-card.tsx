"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, Loader2 } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { confirmMyPayTerms } from "@/app/team/pay-actions"
import { fmtDay, fmtHours, fmtMoney } from "@/lib/pay-shared"
import type { MyPayTerms, PayRateEntry } from "@/lib/pay-rates"
import { PAY_TERMS_ANCHOR } from "@/lib/pay-terms-shared"

function Terms({
  entry,
  title,
  readOnly,
}: {
  entry: PayRateEntry
  title: string
  readOnly: boolean
}) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function confirm(fd: FormData) {
    setError(null)
    startTransition(async () => {
      const res = await confirmMyPayTerms(fd)
      if (res.ok) router.refresh()
      else setError(res.error)
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs font-medium text-muted-foreground">
        {title} · from {fmtDay(entry.effectiveFrom)}
      </p>
      <dl className="grid grid-cols-3 gap-2">
        <div className="flex flex-col gap-0.5 rounded-md bg-secondary p-3">
          <dt className="text-[11px] text-muted-foreground">Per hour</dt>
          <dd className="font-mono text-base font-semibold text-foreground">{fmtMoney(entry.hourlyRate)}</dd>
        </div>
        <div className="flex flex-col gap-0.5 rounded-md bg-secondary p-3">
          <dt className="text-[11px] text-muted-foreground">Hours / week</dt>
          <dd className="font-mono text-base font-semibold text-foreground">
            {entry.contractedHours != null ? fmtHours(entry.contractedHours) : "—"}
          </dd>
        </div>
        <div className="flex flex-col gap-0.5 rounded-md bg-secondary p-3">
          <dt className="text-[11px] text-muted-foreground">Weekly wage</dt>
          <dd className="font-mono text-base font-semibold text-foreground">
            {entry.weeklyWage != null ? fmtMoney(entry.weeklyWage) : "—"}
          </dd>
        </div>
      </dl>

      {entry.acknowledgedAt ? (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden />
          You confirmed these terms on {fmtDay(entry.acknowledgedAt)}
        </p>
      ) : readOnly ? (
        <p className="text-sm text-muted-foreground">Not yet confirmed.</p>
      ) : (
        <form action={confirm} className="flex flex-col gap-2">
          <input type="hidden" name="rateId" value={entry.id} />
          <p className="text-sm leading-relaxed text-foreground">
            Please check these are right. If anything is wrong, speak to your manager or HR before confirming.
          </p>
          <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto sm:self-start">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm my pay terms"}
          </Button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  )
}

export function MyPayCard({ pay, readOnly }: { pay: MyPayTerms; readOnly: boolean }) {
  const needsConfirming = [pay.current, pay.next].some((e) => e && !e.acknowledgedAt)

  return (
    <Card
      id={PAY_TERMS_ANCHOR}
      className={`flex scroll-mt-24 flex-col gap-4 p-5 ${needsConfirming ? "border-amber-500/50" : ""}`}
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-foreground">Your pay</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Set by HR. Your weekly wage is your hourly rate times your contracted hours.
        </p>
      </div>
      {pay.current && <Terms entry={pay.current} title="Current" readOnly={readOnly} />}
      {pay.next && (
        <div className={pay.current ? "border-t border-border pt-4" : ""}>
          <Terms entry={pay.next} title="Upcoming change" readOnly={readOnly} />
        </div>
      )}
    </Card>
  )
}
