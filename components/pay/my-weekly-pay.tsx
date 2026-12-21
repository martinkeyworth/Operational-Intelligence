import Link from "next/link"
import { PayConfirmForm } from "@/components/pay/pay-confirm-form"
import { barberIdForUser, individualConfirmSchemaReady, loadPayTimelines, payConfirmSchemaReady, PAY_CONFIRM_LOCK } from "@/lib/pay-oversight"
import { myPayWeeksToConfirm } from "@/lib/pay-oversight-shared"

/**
 * The signed-in person's own weekly-pay confirmations. Loads ONLY the viewer's
 * own barber record (by session user id), so nobody can confirm for anyone else.
 */
export async function MyWeeklyPay({ user }: { user: { id: string; name: string } }) {
  const barberId = await barberIdForUser(user.id)
  if (!barberId) return null
  const [t] = await loadPayTimelines([barberId])
  if (!t || t.person.userId !== user.id || t.person.scope.kind === "excluded") return null
  const { outstanding, disputed, confirmedCount } = myPayWeeksToConfirm(t.weeks)
  if (!outstanding.length && !disputed.length && !confirmedCount) return null
  const locked = process.env.VERCEL_ENV !== "production" || !(await payConfirmSchemaReady()) || !(await individualConfirmSchemaReady())

  return (
    <section id="my-weekly-pay" aria-labelledby="my-weekly-pay-h" className="flex flex-col rounded-lg border border-border bg-card md:col-span-2 xl:col-span-3">
      <header className="flex items-start justify-between gap-3 border-b border-border p-4">
        <div className="flex flex-col gap-1">
          <h2 id="my-weekly-pay-h" className="text-base font-semibold text-foreground">
            Confirm your weekly pay
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            For each week, confirm you were paid correctly or raise a dispute. Only you can do this — your manager confirms
            separately that they paid you. Confirming cash received does not count as this.
          </p>
        </div>
        <span
          className={`rounded-md px-2 py-0.5 font-mono text-sm tabular-nums ${outstanding.length ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          aria-label={`${outstanding.length} weeks outstanding`}
        >
          {outstanding.length}
        </span>
      </header>
      {locked && outstanding.length > 0 && <p role="status" className="border-b border-border p-4 text-sm text-muted-foreground">{PAY_CONFIRM_LOCK}</p>}
      <ul className="flex flex-col divide-y divide-border">
        {outstanding.map((w) => (
          <li key={w.weekEnding} className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-medium text-foreground">Week ending {w.weekEnding}</span>
              <span className="font-mono text-sm tabular-nums text-muted-foreground">
                {w.hoursLabel} · £{w.paid.toFixed(2)} paid
              </span>
            </div>
            {locked ? null : (
              <PayConfirmForm
                barberId={barberId}
                week={w.weekEnding}
                side="individual"
                label="Confirm pay correct"
                statement={`I, ${user.name}, confirm I have been paid correctly — £${w.paid.toFixed(2)} for ${w.hoursLabel} — for the week ending ${w.weekEnding}.`}
              />
            )}
          </li>
        ))}
        {disputed.map((w) => (
          <li key={w.weekEnding} className="flex flex-col gap-1 p-4">
            <span className="text-sm font-medium text-foreground">Week ending {w.weekEnding} — dispute raised</span>
            <span className="text-xs text-muted-foreground">{w.individual.source} · HR will resolve this with you.</span>
          </li>
        ))}
      </ul>
      <p className="mt-auto border-t border-border px-4 py-3 text-xs text-muted-foreground">
        {confirmedCount} week{confirmedCount === 1 ? "" : "s"} already confirmed by you.{" "}
        <Link href={`/people/${barberId}`} className="font-medium text-primary hover:underline">
          Your record
        </Link>
      </p>
    </section>
  )
}
