import Link from "next/link"
import { ShieldCheck } from "lucide-react"
import { requirePayAdmin } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { HolidayEntitlementCard } from "@/components/holiday-entitlement-card"
import { getApprenticeHolidayRecords, getHolidayPolicy, holidaySchemaReady } from "@/lib/holiday"
import { NON_APPRENTICE_ALLOWANCE_FOOTNOTE, fmtHours, suggestedAllowanceLabel } from "@/lib/holiday-shared"
import { londonToday } from "@/lib/pay-rates"
import { isIsoDate } from "@/lib/rota-shared"
import { fmtDay } from "@/lib/pay-shared"

export const dynamic = "force-dynamic"

export default async function HolidayAdminPage({ searchParams }: { searchParams: Promise<{ asOf?: string }> }) {
  await requirePayAdmin()
  const params = await searchParams
  const today = londonToday()
  const asOf = params.asOf && isIsoDate(params.asOf) ? params.asOf : today
  const [records, policy, ready] = await Promise.all([
    getApprenticeHolidayRecords(asOf),
    getHolidayPolicy(asOf),
    holidaySchemaReady(),
  ])
  const yearEnd = `${asOf.slice(0, 4)}-12-31`

  return (
    <>
      <PageHeader
        meta="HR · Martin, Cosmin & Luke"
        title="Apprentice holiday"
        subtitle="Statutory holiday entitlement for each apprentice, in hours: 5.6 weeks × contracted weekly hours, built up at 1/12 a month. Day figures are an equivalent only. The leave year runs 1 January to 31 December."
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          Secure area
        </span>
      </PageHeader>

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <section aria-labelledby="policy-heading" className="flex flex-col gap-2 rounded-lg border border-border p-4">
          <h2 id="policy-heading" className="text-sm font-semibold text-foreground">
            Holiday policy in force
          </h2>
          <ul className="flex flex-col gap-1 text-sm leading-relaxed text-muted-foreground">
            <li>Carry-over: {policy.carryOverHours > 0 ? `up to ${fmtHours(policy.carryOverHours)}` : "none (statutory only)"}.</li>
            <li>
              Leave missed through sickness or family leave carries over and expires after{" "}
              {policy.protectedCarryExpiryMonths} months.
            </li>
            <li>Booking more than has built up: {policy.overdraw === "block" ? "blocked" : "allowed with a warning"}.</li>
            <li>Flag before year end when more than {policy.largeBalancePct}% of the year is still unused.</li>
            <li>Holiday pay = hours taken × average hourly rate (worked pay ÷ worked hours over up to 52 paid weeks). With less history the weeks available are used and noted; with none, the hourly rate in force.</li>
            <li>Bookings deduct the rostered paid hours of each working day covered.</li>
          </ul>
          {!ready && (
            <p className="text-xs text-muted-foreground">
              The Stage 7 database migration isn't applied yet, so these are the default settings and nothing here can be changed.
            </p>
          )}
        </section>

        <nav aria-label="Date to show" className="flex flex-wrap gap-2 text-sm">
          <Link
            href="/admin/holiday"
            className="rounded-full border border-border px-3 py-1.5 text-foreground hover:bg-secondary"
            aria-current={asOf === today ? "page" : undefined}
          >
            Today
          </Link>
          <Link
            href={`/admin/holiday?asOf=${yearEnd}`}
            className="rounded-full border border-border px-3 py-1.5 text-foreground hover:bg-secondary"
            aria-current={asOf === yearEnd ? "page" : undefined}
          >
            {fmtDay(yearEnd)} (year end)
          </Link>
        </nav>

        <p className="text-xs leading-relaxed text-muted-foreground">
          Non-apprentices are not shown here. Their holiday figure is {suggestedAllowanceLabel(28)}.{" "}
          {NON_APPRENTICE_ALLOWANCE_FOOTNOTE}
        </p>

        {records.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active apprentices. Tick “Apprentice” on a team member to add them here.</p>
        ) : (
          <div className="flex flex-col gap-4">
            {records.map((r) => (
              <HolidayEntitlementCard key={r.barberId} record={r} showName canConfirm />
            ))}
          </div>
        )}
      </div>
    </>
  )
}
