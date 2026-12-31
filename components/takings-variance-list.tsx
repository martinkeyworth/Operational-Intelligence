import { explainedPence, formatPence, varianceRows, type VarianceLine } from "@/lib/takings-variance-shared"

/** Read-only, full listing of a week's explained variances (manager confirmation). */
export function TakingsVarianceList({ lines }: { lines: VarianceLine[] }) {
  const rows = varianceRows(lines)
  return (
    <section className="flex flex-col gap-2" aria-labelledby="variance-list-heading">
      <h3 id="variance-list-heading" className="text-sm font-semibold text-foreground">
        Explained variances
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No variances explained for this week.</p>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">
            The barber explained why their RTB differs from the RTB due. Your confirmation covers these explanations as well
            as the figures above.
          </p>
          <ul className="flex flex-col gap-2" data-testid="variance-lines">
            {rows.map((r) => (
              <li key={r.key} className="flex flex-col gap-1 rounded-md border border-border p-3 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-foreground">{r.reasonLabel}</span>
                  <span className="tabular-nums text-foreground">{r.amount}</span>
                </div>
                {r.note ? <p className="leading-relaxed text-foreground">{r.note}</p> : null}
                {r.by || r.at ? (
                  <p className="text-xs text-muted-foreground">
                    Added{r.by ? ` by ${r.by}` : ""}
                    {r.at ? ` on ${new Date(r.at).toLocaleString("en-GB")}` : ""}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-2 text-sm">
            <span className="text-muted-foreground">Total explained</span>
            <span className="font-medium tabular-nums text-foreground">{formatPence(explainedPence(lines))}</span>
          </p>
        </>
      )}
    </section>
  )
}
