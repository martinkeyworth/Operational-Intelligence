import { formatFactValue, type Fact } from "@/lib/muse/fact-pack-shared"

const STATUS_LABEL: Record<Fact["status"], string> = {
  "insufficient-data": "Insufficient data",
  ahead: "Ahead of target",
  behind: "Behind target",
  "on-target": "On target",
  "no-target": "No target set",
}

export function FactTable({ facts }: { facts: Fact[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">ID</th>
            <th className="px-3 py-2 font-medium">Fact</th>
            <th className="px-3 py-2 text-right font-medium">Actual</th>
            <th className="px-3 py-2 text-right font-medium">Target</th>
            <th className="px-3 py-2 text-right font-medium">Variance</th>
            <th className="px-3 py-2 text-right font-medium">Week on week</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Source / freshness</th>
          </tr>
        </thead>
        <tbody>
          {facts.map((f) => (
            <tr key={f.id} id={f.id} className="border-t border-border target:bg-primary/10">
              <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{f.id}</td>
              <td className="px-3 py-2 text-foreground">
                {f.label}
                {f.scope.name && <span className="text-muted-foreground"> · {f.scope.name}</span>}
              </td>
              <td className="px-3 py-2 text-right tabular-nums text-foreground">{f.missing ? "—" : formatFactValue(f.actual, f.unit)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{formatFactValue(f.target, f.unit)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{formatFactValue(f.variance, f.unit)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{formatFactValue(f.wowDelta, f.unit)}</td>
              <td className="px-3 py-2 text-xs text-muted-foreground">{STATUS_LABEL[f.status]}</td>
              <td className="px-3 py-2 text-xs text-muted-foreground">
                {f.source} · {f.freshness}
                {f.stale && " (stale)"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
