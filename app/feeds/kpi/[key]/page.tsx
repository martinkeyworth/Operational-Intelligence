import { notFound } from "next/navigation"
import { requireUser } from "@/lib/access"
import { canEnterManual, canSeeArea, canSeeStrategy } from "@/lib/feeds/access-shared"
import { FRESHNESS_LABEL, STRATEGY_KEYS, formatDelta, formatKpi, kpiByKey, manualAllowed, manualExpired } from "@/lib/feeds/kpi-shared"
import { loadFeedsOverview, recordsFor } from "@/lib/feeds/loader"
import { feedWriteBlock } from "@/lib/feeds/schema"
import { FeedsFrame, Section, StatusPill, fmtTime } from "@/components/feeds/frame"
import { ManualValueForm } from "@/components/feeds/forms"

export const dynamic = "force-dynamic"

export default async function KpiDrillPage({ params }: { params: Promise<{ key: string }> }) {
  const { key: raw } = await params
  const key = decodeURIComponent(raw)
  const def = kpiByKey(key)
  if (!def) notFound()
  const user = await requireUser()
  const allowed = canSeeArea(user, def.area) || (canSeeStrategy(user) && (STRATEGY_KEYS as readonly string[]).includes(key))
  const overview = allowed ? await loadFeedsOverview() : null
  const kpi = overview?.kpis.find((k) => k.key === key)
  const records = kpi ? await recordsFor(kpi.refs.filter((r) => r.startsWith("rec:"))) : []
  const manual = (overview?.manual ?? []).filter((m) => m.kpiKey === key)
  const internalRefs = kpi?.refs.filter((r) => !r.startsWith("rec:") && !r.startsWith("manual:")) ?? []
  const canManual = manualAllowed(def) && canEnterManual(user, def.area)
  const block = canManual ? await feedWriteBlock() : null

  return (
    <FeedsFrame user={user} allowed={allowed} title={def.label} subtitle="Where this number comes from, and the records behind it.">
      {kpi && (
        <Section title="Current value">
          <div className="flex flex-col gap-2 rounded-lg border border-border p-4">
            <div className="flex items-center gap-3">
              <span className="font-mono text-3xl font-semibold text-foreground">
                {kpi.value != null && kpi.freshness !== "not-connected" ? formatKpi(kpi.value, kpi.format) : "No current value"}
              </span>
              <StatusPill status={kpi.freshness} label={FRESHNESS_LABEL[kpi.freshness]} />
            </div>
            {formatDelta(kpi) && <p className="text-sm text-muted-foreground">{formatDelta(kpi)}</p>}
            <p className="text-sm text-muted-foreground">Source: {kpi.sourceLabel} ({kpi.origin}) · as of {fmtTime(kpi.asOf)}</p>
            {kpi.note && <p className="text-sm text-foreground">{kpi.note}</p>}
          </div>
        </Section>
      )}

      <Section title="Feed records" description="Deduplicated snapshots and events. Personal data is not stored.">
        {records.length > 0 ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-muted text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Record</th>
                  <th scope="col" className="px-3 py-2 font-medium">Dimension</th>
                  <th scope="col" className="px-3 py-2 font-medium">Value</th>
                  <th scope="col" className="px-3 py-2 font-medium">As of</th>
                  <th scope="col" className="px-3 py-2 font-medium">Received</th>
                  <th scope="col" className="px-3 py-2 font-medium">Via</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td className="px-3 py-2 font-mono text-xs text-foreground">#{r.id}</td>
                    <td className="px-3 py-2 text-foreground">{r.dimension || "all"}</td>
                    <td className="px-3 py-2 font-mono text-foreground">{r.value}</td>
                    <td className="px-3 py-2 text-muted-foreground">{fmtTime(r.asOf)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{fmtTime(r.receivedAt)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{r.connector}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No feed records.</p>
        )}
      </Section>

      {internalRefs.length > 0 && (
        <Section title="App records" description="Derived from this app's own records.">
          <p className="text-sm leading-relaxed text-muted-foreground">{internalRefs.slice(0, 60).join(", ")}{internalRefs.length > 60 ? ` and ${internalRefs.length - 60} more` : ""}</p>
        </Section>
      )}

      {manualAllowed(def) && (
        <Section title="Manual values" description="Only for sources with no API or intake path. Labelled manual, never override fresher feed data, and expire on their review date.">
          {manual.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {manual.map((m) => (
                <li key={m.id} className="flex flex-col gap-1 rounded-md border border-border p-3 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-foreground">{formatKpi(m.value, def.format)}</span>
                    <StatusPill
                      status={m.supersededById ? "superseded" : manualExpired(m, overview!.todayISO) ? "manual-expired" : "manual"}
                      label={m.supersededById ? "Superseded" : manualExpired(m, overview!.todayISO) ? "Manual (expired)" : "Manual"}
                    />
                  </div>
                  <span className="text-muted-foreground">As of {m.asOf} · review by {m.reviewBy} · by {m.enteredByName}</span>
                  <span className="text-muted-foreground">No API: {m.reasonNoApi}</span>
                  <span className="text-muted-foreground">Source: {m.sourceNote}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No manual values yet.</p>
          )}
          {canManual && overview && <ManualValueForm kpiKey={key} today={overview.todayISO} disabled={block} />}
        </Section>
      )}
    </FeedsFrame>
  )
}
