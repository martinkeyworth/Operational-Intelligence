import { requireUser } from "@/lib/access"
import { canSeeFeeds, visibleAreas } from "@/lib/feeds/access-shared"
import { exceptionsFor } from "@/lib/feeds/freshness-shared"
import { kpisForArea } from "@/lib/feeds/kpi-shared"
import { loadFeedsOverview, PERIOD_DAYS } from "@/lib/feeds/loader"
import { AREA_OWNERS } from "@/lib/feeds/registry-shared"
import { FeedsFrame, Section, StatusPill } from "@/components/feeds/frame"
import { KpiCard } from "@/components/feeds/kpi-card"

export const metadata = { title: "Data feeds" }
export const dynamic = "force-dynamic"

export default async function FeedsPage() {
  const user = await requireUser()
  const allowed = canSeeFeeds(user)
  const overview = allowed ? await loadFeedsOverview() : null
  const areas = visibleAreas(user)
  const mine = overview ? exceptionsFor(user.email ?? "", overview.exceptions) : []
  const byKey = new Map(overview?.kpis.map((k) => [k.key, k]) ?? [])

  return (
    <FeedsFrame
      user={user}
      allowed={allowed}
      active="/feeds"
      title="Data feeds"
      subtitle={`Every figure comes from a source system or this app's own records, with its as-of time. Comparisons are against the previous ${PERIOD_DAYS} days.`}
    >
      {mine.length > 0 && (
        <Section title="Feed problems routed to you" description="Stale, failing or unconnected sources you own. Their KPIs show the problem instead of old numbers.">
          <ul className="flex flex-col gap-2">
            {mine.map((e) => (
              <li key={`${e.feedId}-${e.kind}`} className="flex flex-col gap-1 rounded-md border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-foreground">{e.detail}</span>
                <StatusPill status={e.kind} label={e.kind.replace("-", " ")} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {areas.map((area) => {
        const kpis = kpisForArea(area).map((d) => byKey.get(d.key)).filter((k) => !!k)
        return (
          <Section key={area} title={AREA_OWNERS[area].label} description={`Owner: ${AREA_OWNERS[area].name}`}>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {kpis.map((k) => (
                <li key={k!.key}>
                  <KpiCard kpi={k!} />
                </li>
              ))}
            </ul>
          </Section>
        )
      })}
    </FeedsFrame>
  )
}
