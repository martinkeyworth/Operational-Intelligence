import { Badge } from "@/components/ui/badge"
import { fmtMoney } from "@/lib/pay-shared"
import { NMW_RESULT_LABEL, type NmwResult } from "@/lib/nmw/nmw-shared"
import type { NmwPayWeek } from "@/lib/nmw/server"

const TONE: Record<NmwResult, string> = {
  PASS: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  ZERO_HEADROOM: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  BELOW_NMW: "bg-destructive/15 text-destructive",
  INSUFFICIENT_DATA: "bg-muted text-muted-foreground",
}

const money = (n: number | null) => (n == null ? "—" : fmtMoney(n))

export function NmwPayWeekPanel({ data, showReportLink }: { data: NmwPayWeek; showReportLink: boolean }) {
  const w = data.week
  const o = w?.outcome
  return (
    <section aria-labelledby="nmw-panel-title" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="nmw-panel-title" className="text-sm font-semibold text-foreground">
          National Minimum Wage check
        </h2>
        {o ? (
          <Badge className={TONE[o.result]}>
            {NMW_RESULT_LABEL[o.result]}
            {o.result === "BELOW_NMW" ? ` · ${fmtMoney(o.shortfall)} short` : ""}
          </Badge>
        ) : (
          <Badge className={TONE.INSUFFICIENT_DATA}>Not checked</Badge>
        )}
      </div>

      {!w || !o ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {data.person
            ? "There is no wage record or payslip with a stated pay period covering this week, so it cannot be checked against the minimum wage."
            : "This person is not in the minimum wage record."}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Rate band</dt>
              <dd className="text-foreground">{w.bandName ?? "Cannot be fixed"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Minimum rate</dt>
              <dd className="font-mono tabular-nums text-foreground">{o.rate == null ? "—" : `${fmtMoney(o.rate)}/h`}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Pay counted for NMW</dt>
              <dd className="font-mono tabular-nums text-foreground">{money(o.nmwPay)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Effective hourly rate</dt>
              <dd className="font-mono tabular-nums text-foreground">{o.effectiveRate == null ? "—" : `${fmtMoney(o.effectiveRate)}/h`}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Hours counted</dt>
              <dd className="font-mono tabular-nums text-foreground">{o.hours ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Required</dt>
              <dd className="font-mono tabular-nums text-foreground">{money(o.required)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Rate fixed on</dt>
              <dd className="text-foreground">{w.basis.basisDate}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Source</dt>
              <dd className="text-foreground">{w.ref}</dd>
            </div>
          </dl>
          {o.gaps.length > 0 && (
            <div className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-foreground">Missing before this can be checked</span>
              <ul className="list-disc pl-5 leading-relaxed text-muted-foreground">
                {o.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            SSP and holiday pay are left out of the check. The rate is fixed at the start of the pay period, or the first
            day employed if later. Confirming pay below does not change this result.
          </p>
        </>
      )}

      {showReportLink && (
        <a href="/admin/compliance/nmw" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          Open the full minimum wage record
        </a>
      )}
    </section>
  )
}
