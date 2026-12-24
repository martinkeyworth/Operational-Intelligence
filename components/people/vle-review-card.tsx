import type { VleRecordView } from "@/lib/vle/vle-review"
import { dayLabel, evidenceOf, monthLabel, type FlagState } from "@/lib/vle/vle-review-shared"

const TONE: Record<FlagState, string> = {
  confirmed: "text-foreground",
  due: "font-medium text-destructive",
  missing: "font-medium text-destructive",
  "not-yet-due": "text-muted-foreground",
  "awaiting-signup": "text-muted-foreground",
  "on-break": "text-muted-foreground",
}

export function VleReviewCard({ view }: { view: VleRecordView }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="mb-1 text-sm font-semibold text-foreground">Training provider reviews (VLE)</h3>
      <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
        {view.ready
          ? `${view.summary.label}. Monthly in arrears: each month is expected by the 7th of the next. Evidence is the review number and status read from the Achievement Training VLE, and the date of the check (the VLE shows no review dates).`
          : "VLE review flags are not switched on yet."}
      </p>
      {view.flags.length > 0 && (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {view.flags.map((f) => (
            <li key={f.month} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <span className="text-sm text-foreground">{monthLabel(f.month)}</span>
              <span className="flex flex-col sm:items-end">
                <span className={`text-sm ${TONE[f.state]}`}>{f.label}</span>
                <span className="text-xs text-muted-foreground">
                  {f.evidence ?? `Expected by ${dayLabel(f.expectedBy)}`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {view.checks.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-medium text-foreground">Check history ({view.checks.length})</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {view.checks.map((c) => (
              <li key={c.id} className="text-xs leading-relaxed text-muted-foreground">
                {monthLabel(c.month)}: {evidenceOf(c)} — {c.source}
                {c.sourceNote ? ` (${c.sourceNote})` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
