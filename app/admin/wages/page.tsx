import Link from "next/link"
import { ChevronLeft, ChevronRight, ShieldCheck } from "lucide-react"
import { requirePayAdmin } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { Badge } from "@/components/ui/badge"
import { WageStatusBadge, WageSummary } from "@/components/wage-summary"
import { WagePaymentForm } from "@/components/wage-payment-form"
import { londonToday } from "@/lib/pay-rates"
import { getHoursPeople, getHoursStatusForWeek } from "@/lib/hours"
import { getOutstandingWages, getWageViewsForWeek } from "@/lib/wages"
import { getWageReconciliation } from "@/lib/compliance"
import { WageReconciliationPanel } from "@/components/wage-reconciliation-panel"
import { addDaysIso, dayOfWeek, fmtMins, isIsoDate, weekEndingFor } from "@/lib/rota-shared"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"

export const dynamic = "force-dynamic"

export default async function WagesPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const hr = await requirePayAdmin()
  const params = await searchParams
  const today = londonToday()
  const currentWeek = weekEndingFor(today)
  const requested = params.week && isIsoDate(params.week) && dayOfWeek(params.week) === 6 ? params.week : null
  const weekEnding = requested && requested <= currentWeek ? requested : addDaysIso(currentWeek, -7)

  const [people, hoursStatus, wages, outstanding, reconciliation] = await Promise.all([
    getHoursPeople(hr),
    getHoursStatusForWeek(weekEnding),
    getWageViewsForWeek(weekEnding),
    getOutstandingWages(),
    getWageReconciliation(),
  ])
  const otherOutstanding = outstanding.filter((w) => w.weekEnding !== weekEnding)
  const totalOwed = outstanding.reduce((s, w) => s + Math.max(0, w.balance ?? 0), 0)
  const hrefFor = (w: string) => `/admin/wages?week=${w}`

  return (
    <>
      <PageHeader
        meta="HR · Martin, Cosmin & Luke"
        title="Wages"
        subtitle="Weekly wages worked out from the hours each manager confirms and the hourly rate in force each day, checked against minimum wage. Record each bank or cash payment here."
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          Secure area
        </span>
      </PageHeader>

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <WageReconciliationPanel rec={reconciliation} />

        <section aria-labelledby="owed-heading" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="owed-heading" className="text-sm font-semibold text-foreground">
              Still owed
            </h2>
            <span className="font-mono text-sm font-semibold text-foreground">{fmtMoney(totalOwed)}</span>
          </div>
          {outstanding.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every calculated wage has been paid.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
              {outstanding.map((w) => (
                <li key={w.id}>
                  <Link
                    href={`${hrefFor(w.weekEnding)}#wage-${w.barberId}`}
                    className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-3"
                  >
                    <span className="flex flex-col">
                      <span className="text-sm font-medium text-foreground">
                        {w.name}
                        {!w.active && <span className="text-muted-foreground"> (left)</span>}
                      </span>
                      <span className="text-xs text-muted-foreground">Week ending {fmtDay(w.weekEnding)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <WageStatusBadge status={w.status} />
                      <span className="font-mono text-sm text-foreground">
                        {w.balance == null ? "—" : fmtMoney(w.balance)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {otherOutstanding.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Includes {otherOutstanding.length} from other weeks — tap one to open it.
            </p>
          )}
        </section>

        <section aria-labelledby="week-heading" className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <Link
              href={hrefFor(addDaysIso(weekEnding, -7))}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
              aria-label="Previous week"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
            <h2 id="week-heading" className="text-center text-sm font-semibold text-foreground">
              Week ending {fmtDay(weekEnding)}
            </h2>
            {weekEnding < currentWeek ? (
              <Link
                href={hrefFor(addDaysIso(weekEnding, 7))}
                className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
                aria-label="Next week"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            ) : (
              <span className="h-11 w-11" aria-hidden="true" />
            )}
          </div>

          {people.length === 0 && <p className="text-sm text-muted-foreground">No apprentices found.</p>}

          <ul className="flex flex-col gap-4">
            {people.map((p) => {
              const hours = hoursStatus.get(p.barberId)
              const wage = wages.get(p.barberId)
              return (
                <li
                  key={p.barberId}
                  id={`wage-${p.barberId}`}
                  className="flex scroll-mt-24 flex-col gap-4 rounded-lg border border-border bg-card p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-col">
                      <span className="text-sm font-semibold text-foreground">
                        {p.name}
                        {!p.active && <span className="font-normal text-muted-foreground"> (left)</span>}
                      </span>
                      <span className="text-xs text-muted-foreground">{p.siteName}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={hours?.status === "confirmed" ? "secondary" : "outline"} className="text-[10px]">
                        {hours?.status === "confirmed"
                          ? `Hours confirmed · ${fmtMins(hours.paidMins)}`
                          : hours
                            ? "Hours in draft"
                            : "No hours yet"}
                      </Badge>
                      <Link
                        href={`/team/hours?barber=${p.barberId}&week=${weekEnding}`}
                        className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                      >
                        Hours
                      </Link>
                    </div>
                  </div>
                  {wage ? (
                    <>
                      <WageSummary wage={wage} />
                      <WagePaymentForm wage={wage} today={today} />
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      The wage is worked out once the manager confirms this week&apos;s hours.
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      </div>
    </>
  )
}
