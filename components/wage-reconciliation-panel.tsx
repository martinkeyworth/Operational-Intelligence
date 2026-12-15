import Link from "next/link"
import { Card } from "@/components/ui/card"
import type { WageReconciliation } from "@/lib/compliance"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"

/** Wages ledger vs Compliance: owed weeks must equal open "wage owed" issues. */
export function WageReconciliationPanel({ rec }: { rec: WageReconciliation }) {
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="wage-rec-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="wage-rec-heading" className="text-base font-semibold text-foreground">
          Wages ↔ Compliance reconciliation
        </h2>
        <p className="text-sm font-medium text-foreground">
          {rec.reconciled ? "Reconciled" : "Does not reconcile"}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div className="flex flex-col gap-0.5 rounded-md bg-secondary px-3 py-2">
          <dt className="text-muted-foreground">Owed weeks in Wages</dt>
          <dd className="text-lg font-semibold text-foreground">{rec.owedWeeks}</dd>
        </div>
        <div className="flex flex-col gap-0.5 rounded-md bg-secondary px-3 py-2">
          <dt className="text-muted-foreground">Open owed-week issues</dt>
          <dd className="text-lg font-semibold text-foreground">{rec.openOwedIssues}</dd>
        </div>
      </dl>
      {rec.missingIssue.length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-medium text-foreground">Owed in Wages with no open issue ({rec.missingIssue.length}):</p>
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {rec.missingIssue.map((m) => (
              <li key={`${m.barberId}-${m.weekEnding}`}>
                {m.name} · w/e {fmtDay(m.weekEnding)} · {m.balance == null ? "can't calculate" : fmtMoney(m.balance)}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">Run the checks on the Compliance screen to raise them.</p>
        </div>
      )}
      {rec.orphanIssues.length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-medium text-foreground">Open issue but nothing owed in Wages ({rec.orphanIssues.length}):</p>
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {rec.orphanIssues.map((o) => (
              <li key={o.id}>
                <Link href={`/admin/compliance/${o.barberId}`} className="text-primary underline-offset-4 hover:underline">
                  {o.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
