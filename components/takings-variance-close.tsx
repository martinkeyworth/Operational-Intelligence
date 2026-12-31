import { formatPence, type SiteVarianceSummary } from "@/lib/takings-variance-shared"

/** Weekly close: explained takings variances by reason, per site, with every line. */
export function TakingsVarianceClose({ sites }: { sites: SiteVarianceSummary[] }) {
  if (sites.length === 0)
    return <p className="text-sm text-muted-foreground">No explained takings variances for this week.</p>
  return (
    <div className="flex flex-col gap-4">
      {sites.map((s) => (
        <div key={s.siteId} className="flex flex-col gap-2 rounded-md border border-border p-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">{s.siteName}</h3>
            <span className="text-sm font-medium tabular-nums text-foreground">{formatPence(s.totalPence)}</span>
          </div>
          <table className="w-full text-sm">
            <caption className="sr-only">{`Explained variances by reason at ${s.siteName}`}</caption>
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th scope="col" className="py-1 font-normal">Reason</th>
                <th scope="col" className="py-1 text-right font-normal">Lines</th>
                <th scope="col" className="py-1 text-right font-normal">Total</th>
              </tr>
            </thead>
            <tbody>
              {s.byReason.map((r) => (
                <tr key={r.reason} className="border-t border-border">
                  <td className="py-1 text-foreground">{r.label}</td>
                  <td className="py-1 text-right tabular-nums text-foreground">{r.count}</td>
                  <td className="py-1 text-right tabular-nums text-foreground">{formatPence(r.pence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{`Show ${s.lines.length} line${s.lines.length === 1 ? "" : "s"}`}</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {s.lines.map((l) => (
                <li key={l.key} className="flex flex-col gap-0.5 border-t border-border pt-1">
                  <span className="flex justify-between gap-2 text-foreground">
                    <span>{`${l.barberName} · ${l.reasonLabel}`}</span>
                    <span className="tabular-nums">{l.amount}</span>
                  </span>
                  {l.note ? <span className="leading-relaxed text-muted-foreground">{l.note}</span> : null}
                </li>
              ))}
            </ul>
          </details>
        </div>
      ))}
    </div>
  )
}
