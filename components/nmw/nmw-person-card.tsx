import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { fmtMoney } from "@/lib/pay-shared"
import { NMW_RESULT_LABEL, type NmwResult } from "@/lib/nmw/nmw-shared"
import type { NmwPersonReport } from "@/lib/nmw/server"

const TONE: Record<NmwResult, string> = {
  PASS: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  ZERO_HEADROOM: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  BELOW_NMW: "bg-destructive/15 text-destructive",
  INSUFFICIENT_DATA: "bg-muted text-muted-foreground",
}

const EVIDENCE: Record<string, string> = {
  "apprentice-flag": "apprentice flag",
  "apprentice-start-date": "apprentice start date",
  "audit-history": "audit history",
  "stated-period": "stated by Martin",
}

export function NmwPersonCard({ person: p }: { person: NmwPersonReport }) {
  const s = p.summary
  return (
    <Card className="flex flex-col gap-3 p-4">
      <details open={s.below > 0}>
        <summary className="flex cursor-pointer list-none flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h2 className="font-semibold">
              {p.name}
              {p.barberId == null ? <span className="ml-2 text-xs font-normal text-muted-foreground">no record in the app</span> : null}
            </h2>
            <p className="text-xs text-muted-foreground">
              {[p.siteName, p.active ? "active" : "not active", p.dateOfBirth ? `DOB ${p.dateOfBirth}` : "DOB not recorded"]
                .filter(Boolean)
                .join(" · ")}
              {p.apprenticeEvidence.length ? ` · apprentice: ${p.apprenticeEvidence.map((e) => EVIDENCE[e] ?? e).join(", ")}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {s.below ? <Badge className={TONE.BELOW_NMW}>{s.below} below · {fmtMoney(s.shortfall)}</Badge> : null}
            {s.zeroHeadroom ? <Badge className={TONE.ZERO_HEADROOM}>{s.zeroHeadroom} zero headroom</Badge> : null}
            {s.pass ? <Badge className={TONE.PASS}>{s.pass} pass</Badge> : null}
            {s.insufficient ? <Badge className={TONE.INSUFFICIENT_DATA}>{s.insufficient} insufficient</Badge> : null}
            {!s.weeks ? <Badge className={TONE.INSUFFICIENT_DATA}>no pay records</Badge> : null}
          </div>
        </summary>

        <div className="mt-3 flex flex-col gap-3">
          {p.periods.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {p.periods.map((x) => (
                <li key={x.period.key} className="leading-relaxed">
                  <span className="font-medium capitalize">{x.period.kind.replace(/-/g, " ")}</span> — {x.label}
                  {x.inWindow ? null : <span className="text-muted-foreground"> · outside the six-year window (kept on the list)</span>}
                  {x.gaps.length ? <span className="text-muted-foreground"> · still needed: {x.gaps.join(", ")}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {s.topGaps.length ? (
            <p className="text-sm leading-relaxed text-muted-foreground">Why periods could not be checked: {s.topGaps.slice(0, 4).join("; ")}</p>
          ) : null}
          {p.weeks.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-medium">Period</th>
                    <th className="py-1 pr-3 font-medium">Band</th>
                    <th className="py-1 pr-3 text-right font-medium">Rate</th>
                    <th className="py-1 pr-3 text-right font-medium">Hours</th>
                    <th className="py-1 pr-3 text-right font-medium">NMW pay</th>
                    <th className="py-1 pr-3 text-right font-medium">Per hour</th>
                    <th className="py-1 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {p.weeks.map((w) => (
                    <tr key={w.ref} className="border-t align-top">
                      <td className="py-1.5 pr-3">
                        {w.periodEnd ? `w/e ${w.periodEnd}` : `paid ${w.payDate}`}
                        <div className="text-xs text-muted-foreground">{w.ref}</div>
                      </td>
                      <td className="py-1.5 pr-3">{w.bandName ?? "—"}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{w.outcome.rate == null ? "—" : fmtMoney(w.outcome.rate)}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{w.hours ?? "—"}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{w.outcome.nmwPay == null ? "—" : fmtMoney(w.outcome.nmwPay)}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{w.outcome.effectiveRate == null ? "—" : fmtMoney(w.outcome.effectiveRate)}</td>
                      <td className="py-1.5">
                        <Badge className={TONE[w.outcome.result]}>
                          {NMW_RESULT_LABEL[w.outcome.result]}
                          {w.outcome.result === "BELOW_NMW" ? ` ${fmtMoney(w.outcome.shortfall)}` : ""}
                        </Badge>
                        {w.outcome.gaps.length ? <div className="mt-1 text-xs text-muted-foreground">{w.outcome.gaps.join("; ")}</div> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </details>
    </Card>
  )
}
