import Link from "next/link"
import { requireUser } from "@/lib/access"
import { Section } from "@/components/feeds/frame"
import { DecisionsFrame, StatusPill, fmtAt } from "@/components/decisions/frame"
import { boardSummary, leaderName, stalled } from "@/lib/decisions/decision-shared"
import { canSeeDecisions, loadDecisionViews, resolveNow } from "@/lib/decisions/server"
import { storeMode } from "@/lib/decisions/store"

export const metadata = { title: "Board decision log (preview)" }
export const dynamic = "force-dynamic"

export default async function BoardDecisionsPage({ searchParams }: { searchParams: Promise<{ asOf?: string }> }) {
  const user = await requireUser()
  const allowed = canSeeDecisions(user)
  const { now, simulated } = resolveNow((await searchParams).asOf)
  const { views } = allowed ? await loadDecisionViews(user, now) : { views: [] }
  const summary = boardSummary(views)
  const stuck = stalled(views)
  const decided = views.filter((v) => v.decided).sort((a, b) => (a.decided!.at < b.decided!.at ? 1 : -1))
  const q = simulated ? `?asOf=${simulated}` : ""

  return (
    <DecisionsFrame
      user={user}
      allowed={allowed}
      active="/decisions/board"
      mode={storeMode()}
      simulated={simulated}
      title="Board decision log"
      subtitle="What each functional leader has decided, what is pending and what is overdue. Martin sees this log; he is never chased."
    >
      <Section title="Decision summary by leader" description="A shared decision counts for each owner. Overdue includes escalated.">
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Leader</th>
                <th className="px-3 py-2 text-right font-medium">Made</th>
                <th className="px-3 py-2 text-right font-medium">Pending</th>
                <th className="px-3 py-2 text-right font-medium">Overdue</th>
                <th className="px-3 py-2 text-right font-medium">of which escalated</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((s) => (
                <tr key={s.email} className="border-t border-border">
                  <td className="px-3 py-2 font-medium text-foreground">{s.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">{s.made}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">{s.pending}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${s.overdue ? "font-semibold text-destructive" : "text-foreground"}`}>{s.overdue}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">{s.escalated}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Stalled decisions">
        {stuck.length === 0 ? (
          <p className="text-sm text-muted-foreground">None overdue.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm text-foreground">
            {stuck.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/decisions/${v.id}${q}`} className="font-medium underline">
                  {v.title}
                </Link>
                <span>
                  {v.daysOverdue} day(s) overdue · {v.ownerEmails.map(leaderName).join(", ")}
                </span>
                <StatusPill status={v.status} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Decisions made">
        {decided.length === 0 ? (
          <p className="text-sm text-muted-foreground">No decisions logged yet.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {decided.map((v) => (
              <li key={v.id} className="flex flex-col gap-1 rounded-md border border-border px-4 py-2">
                <span className="font-medium text-foreground">{v.title}</span>
                <span className="text-foreground">
                  {v.options.find((o) => o.id === v.decided!.optionId)?.label} — {leaderName(v.decided!.by)}, {fmtAt(v.decided!.at)}
                </span>
                {v.decided!.reason && <span className="text-muted-foreground">Reason: {v.decided!.reason}</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </DecisionsFrame>
  )
}
