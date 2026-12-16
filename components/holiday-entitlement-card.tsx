import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { fmtDays, fmtHours } from "@/lib/holiday-shared"
import { fmtDay } from "@/lib/pay-shared"
import type { HolidayRecord } from "@/lib/holiday"

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-base font-semibold text-foreground">{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground">{sub}</dd>}
    </div>
  )
}

const hrs = (n: number | null) => (n == null ? "—" : fmtHours(n))
const eqDays = (n: number | null) => (n == null ? undefined : `≈ ${fmtDays(n)}`)

/** Apprentice statutory holiday entitlement, in HOURS (day-equivalents secondary). */
export function HolidayEntitlementCard({ record, showName = false }: { record: HolidayRecord; showName?: boolean }) {
  const b = record.balance
  const overdrawn = b.remainingAccruedHours != null && b.remainingAccruedHours < -0.004
  return (
    <Card id={showName ? `holiday-${record.barberId}` : "holiday-entitlement"} className="scroll-mt-24 flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-semibold text-foreground text-balance">
            {showName ? record.name : "Statutory holiday entitlement"} · leave year {b.year}
          </h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {record.siteName ? `${record.siteName} · ` : ""}
            {b.contractedHours == null ? "Contracted hours not set" : `${fmtHours(b.contractedHours)} a week`}
            {b.contracted.days == null ? "" : ` over ${fmtDays(b.contracted.days)}`}
            {b.hoursPerDay == null ? "" : ` (${fmtHours(b.hoursPerDay)}/day)`}
            {record.employedFrom ? ` · started ${fmtDay(record.employedFrom)}` : ""}
            {record.leavingDate ? ` · leaving ${fmtDay(record.leavingDate)}` : ""} · as at {fmtDay(b.asOf)}
          </p>
        </div>
        {overdrawn ? (
          <Badge variant="destructive">Overdrawn</Badge>
        ) : b.contractedHours == null || b.contracted.source === "missing" ? (
          <Badge variant="destructive">Hours missing</Badge>
        ) : null}
      </div>

      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Statutory entitlement (year)" value={hrs(b.annualHours)} sub={eqDays(b.dayEq.annual)} />
        <Figure label="This year (pro-rata)" value={hrs(b.yearEntitlementHours)} sub={eqDays(b.dayEq.yearEntitlement)} />
        <Figure label="Accrued to date" value={hrs(b.accruedHours)} sub={eqDays(b.dayEq.accrued)} />
        <Figure label="Taken" value={fmtHours(b.takenHours)} sub={eqDays(b.dayEq.taken)} />
        <Figure
          label="Approved ahead"
          value={fmtHours(b.bookedAheadHours)}
          sub={b.pendingHours ? `${fmtHours(b.pendingHours)} waiting` : eqDays(b.dayEq.bookedAhead)}
        />
        <Figure
          label="Left now"
          value={hrs(b.remainingAccruedHours)}
          sub={b.remainingYearHours == null ? undefined : `${fmtHours(b.remainingYearHours)} by year end`}
        />
      </dl>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Statutory entitlement = 5.6 weeks × contracted weekly hours, built up at 1/12 a month. Hours are the unit used;
        day figures are shown only as an equivalent.
      </p>
      {b.carriedInHours > 0 && (
        <p className="text-xs text-muted-foreground">Includes {fmtHours(b.carriedInHours)} carried in from last year.</p>
      )}
      <p className="text-xs text-muted-foreground">
        Worked-hours accrual check (for varying hours): {fmtHours(b.workedProportionHours)}.
      </p>

      {b.assumptions.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md bg-secondary px-3 py-2 text-xs leading-relaxed text-secondary-foreground">
          {b.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}

      {record.bookings.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-semibold text-foreground">Bookings</h4>
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {record.bookings.map((bk) => (
              <li key={bk.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="text-foreground">
                  {fmtDay(bk.startDate)}
                  {bk.endDate !== bk.startDate ? ` – ${fmtDay(bk.endDate)}` : ""}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {fmtHours(bk.deductibleHours)} deducted ({fmtDays(bk.deductibleDays)} rostered)
                  <Badge variant={bk.status === "Approved" ? "secondary" : "outline"}>{bk.status}</Badge>
                </span>
                {bk.note && <span className="w-full text-xs text-muted-foreground">{bk.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
