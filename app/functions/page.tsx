import { requireDashboard } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader, StatCard } from "@/components/ui-bits"
import { FunctionAreaCard } from "@/components/function-area-card"
import {
  getFunctionAreaSummaries,
  getBusinessScorecard,
  getLeadershipDefaultWeek,
  fmtWeekLong,
} from "@/lib/data"
import { ESCALATED_BASIS } from "@/lib/numbers-shared"

export default async function FunctionsPage() {
  const user = await requireDashboard()
  // Most recent COMPLETED week — not the in-progress week that a daily-takings
  // rollup can create, which would score every area against empty data.
  const week = await getLeadershipDefaultWeek()
  const [areas, scorecard] = await Promise.all([
    getFunctionAreaSummaries(),
    week ? getBusinessScorecard(week) : Promise.resolve(null),
  ])

  const scoreByKey = new Map(
    (scorecard?.areas ?? []).map((a) => [a.key, a]),
  )

  // Factual counts only (RAG retired). Same source as Leadership + Continuity.
  const totalOpen = areas.reduce((s, a) => s + a.open, 0)
  const totalOverdue = areas.reduce((s, a) => s + a.overdue, 0)
  const totalEscalated = areas.reduce((s, a) => s + a.escalated, 0)
  const areasWithOverdue = areas.filter((a) => a.overdue > 0).length

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Functional Reporting"
        title="Functional Areas"
        subtitle="Every business function inputs weekly data and owns a RAID register. Figures below are counts and values only — drill into any area to see its KPIs and manage actions."
      />
      <div className="space-y-8 px-5 py-6 md:px-8">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Open actions" value={totalOpen} sub="Not completed or closed" />
          <StatCard label="Overdue actions" value={totalOverdue} sub="Open, due before today (UK)" />
          <StatCard label="Escalated actions" value={totalEscalated} sub={ESCALATED_BASIS} />
          <StatCard
            label="Areas with overdue items"
            value={`${areasWithOverdue}/${areas.length}`}
            sub={week ? `KPIs W/E ${fmtWeekLong(week)}` : "No KPI week yet"}
          />
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {areas.map((area) => (
            <FunctionAreaCard
              key={area.key}
              area={area}
              score={scoreByKey.get(area.key)}
            />
          ))}
        </div>
      </div>
    </AppShell>
  )
}
