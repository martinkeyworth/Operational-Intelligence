import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { fmtDays, fmtHours, holidaySummary } from "@/lib/holiday-shared"
import { fmtDay } from "@/lib/pay-shared"
import type { HolidayRecord } from "@/lib/holiday"
import type { LedgerRow } from "@/lib/holiday-deduction-shared"
import { AbsenceReasonForm } from "@/components/absence-reason-form"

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
const OUTCOME_LABEL: Partial<Record<LedgerRow["outcome"], string>> = {
  deduct: "Holiday taken",
  worked: "Worked",
  "not-rostered": "Not rostered",
  "recognised-holiday": "Recognised holiday",
  "awaiting-confirmation": "Awaiting manager",
  "sickness-route": "Sickness / SSP",
  "no-deduction-reason": "Not holiday",
  "blocked-insufficient": "Blocked: not enough holiday",
  "deducted-via-booking": "In booking",
  "not-applicable": "Self-employed",
}

export function HolidayEntitlementCard({
  record,
  showName = false,
  canConfirm = false,
}: {
  record: HolidayRecord
  showName?: boolean
  /** HR/manager surface: show the confirm-reason control. Server action re-checks authority. */
  canConfirm?: boolean
}) {
  const b = record.balance
  const summary = holidaySummary(b)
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
        <Figure label="Built up so far" value={hrs(b.accruedHours)} sub={eqDays(b.dayEq.accrued)} />
        <Figure label="Taken" value={fmtHours(b.takenHours)} sub={eqDays(b.dayEq.taken)} />
        <Figure
          label="Approved ahead"
          value={fmtHours(b.bookedAheadHours)}
          sub={b.pendingHours ? `${fmtHours(b.pendingHours)} waiting` : eqDays(b.dayEq.bookedAhead)}
        />
        <Figure
          label="Left this year"
          value={summary.ok ? fmtHours(summary.remainingHours) : "Not worked out"}
          sub={summary.ok ? "Pro-rata − taken − approved ahead" : undefined}
        />
      </dl>
      {!summary.ok && <p className="text-xs leading-relaxed text-foreground">{summary.reason}</p>}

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

      {record.deductionLedger.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-semibold text-foreground">Bank and recognised holidays (rota-driven)</h4>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Holiday is only taken when you were rostered and your manager confirms the day off was holiday. 25 December
            and 1 January are never taken from holiday.
          </p>
          {canConfirm && record.ledgerWriteBlock && (
            <p className="rounded-md bg-secondary px-3 py-2 text-xs text-secondary-foreground">{record.ledgerWriteBlock}</p>
          )}
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {record.deductionLedger.map((r) => (
              <li key={r.date} className="flex flex-col gap-1.5 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-foreground">
                    {fmtDay(r.date)} · {r.publicHoliday ?? (r.recognised ? "Recognised holiday" : "")}
                  </span>
                  <span className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
                    rostered {fmtHours(r.rosteredHours)} · deducted {fmtHours(r.hoursDeducted)}
                    {r.balanceAfter != null && ` · balance ${fmtHours(r.balanceAfter)}`}
                    <Badge variant={r.needsManager ? "outline" : "secondary"}>{OUTCOME_LABEL[r.outcome] ?? r.outcome}</Badge>
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {r.explanation}
                  {r.rotaSource && ` Rota: ${r.rotaSource}.`}
                  {r.confirmedByName && ` Confirmed by ${r.confirmedByName}.`}
                </p>
                {canConfirm && !record.ledgerWriteBlock && r.rosteredHours > 0 && !r.coveredByBooking && !r.recognised && (
                  <AbsenceReasonForm barberId={record.barberId} date={r.date} current={r.reason} recognised={r.recognised} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
