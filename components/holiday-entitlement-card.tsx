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

const dash = (n: number | null, f: (n: number) => string) => (n == null ? "—" : f(n))

export function HolidayEntitlementCard({ record, showName = false }: { record: HolidayRecord; showName?: boolean }) {
  const b = record.balance
  const overdrawn = b.remainingAccruedDays != null && b.remainingAccruedDays < -0.004
  return (
    <Card id={showName ? `holiday-${record.barberId}` : "holiday-entitlement"} className="scroll-mt-24 flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-semibold text-foreground text-balance">
            {showName ? record.name : "Paid holiday"} · leave year {b.year}
          </h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {record.siteName ? `${record.siteName} · ` : ""}
            {b.contracted.days == null ? "Contracted days not set" : `${fmtDays(b.contracted.days)} a week`}
            {record.employedFrom ? ` · started ${fmtDay(record.employedFrom)}` : ""}
            {record.leavingDate ? ` · leaving ${fmtDay(record.leavingDate)}` : ""} · as at {fmtDay(b.asOf)}
          </p>
        </div>
        {overdrawn ? (
          <Badge variant="destructive">Overdrawn</Badge>
        ) : b.contracted.source === "missing" ? (
          <Badge variant="destructive">Pattern missing</Badge>
        ) : null}
      </div>

      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Figure
          label="Annual entitlement"
          value={dash(b.annualDays, fmtDays)}
          sub={b.annualHours == null ? undefined : fmtHours(b.annualHours)}
        />
        <Figure label="This year (pro-rata)" value={dash(b.yearEntitlementDays, fmtDays)} />
        <Figure
          label="Accrued to date"
          value={dash(b.accruedDays, fmtDays)}
          sub={b.accruedHours == null ? undefined : fmtHours(b.accruedHours)}
        />
        <Figure label="Taken" value={fmtDays(b.takenDays)} />
        <Figure
          label="Approved ahead"
          value={fmtDays(b.bookedAheadDays)}
          sub={b.pendingDays ? `${fmtDays(b.pendingDays)} waiting` : undefined}
        />
        <Figure
          label="Left now"
          value={dash(b.remainingAccruedDays, fmtDays)}
          sub={b.remainingYearDays == null ? undefined : `${fmtDays(b.remainingYearDays)} by year end`}
        />
      </dl>

      {b.carriedInDays > 0 && (
        <p className="text-xs text-muted-foreground">Includes {fmtDays(b.carriedInDays)} carried in from last year.</p>
      )}
      <p className="text-xs text-muted-foreground">
        Worked-hours accrual (for varying hours): {fmtHours(b.workedProportionHours)}
        {b.workedProportionDays == null ? "" : ` ≈ ${fmtDays(b.workedProportionDays)}`}.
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
                  {fmtDays(bk.deductibleDays)} deducted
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
