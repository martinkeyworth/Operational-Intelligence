import Link from "next/link"
import { FRESHNESS_LABEL, formatDelta, formatKpi, type DerivedKpi } from "@/lib/feeds/kpi-shared"
import { StatusPill, fmtTime } from "./frame"

/** One derived KPI. Never shows a number without its source, as-of and freshness. */
export function KpiCard({ kpi }: { kpi: DerivedKpi }) {
  const showValue = kpi.value != null && kpi.freshness !== "not-connected" && kpi.freshness !== "awaiting-data" && kpi.freshness !== "no-source"
  const delta = showValue ? formatDelta(kpi) : null
  return (
    <Link
      href={`/feeds/kpi/${encodeURIComponent(kpi.key)}`}
      className="flex h-full flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground transition-colors hover:bg-muted"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-medium text-pretty">{kpi.label}</h3>
        <StatusPill status={kpi.freshness} label={FRESHNESS_LABEL[kpi.freshness]} />
      </div>
      <p className={showValue ? "font-mono text-2xl font-semibold" : "text-sm text-muted-foreground"}>
        {showValue ? formatKpi(kpi.value, kpi.format) : kpi.freshness === "not-connected" ? "Not connected" : "No data yet"}
      </p>
      {delta && <p className="text-xs text-muted-foreground">{delta}</p>}
      <dl className="mt-auto flex flex-col gap-0.5 text-xs text-muted-foreground">
        <div className="flex gap-1">
          <dt>Source:</dt>
          <dd>{kpi.origin === "manual" ? `${kpi.sourceLabel} (manual)` : kpi.sourceLabel}</dd>
        </div>
        <div className="flex gap-1">
          <dt>As of:</dt>
          <dd>{fmtTime(kpi.asOf)}</dd>
        </div>
      </dl>
    </Link>
  )
}
