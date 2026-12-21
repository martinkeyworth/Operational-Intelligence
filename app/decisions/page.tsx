import Link from "next/link"
import { requireUser } from "@/lib/access"
import { Section } from "@/components/feeds/frame"
import { DecisionsFrame, StatusPill, fmtDate } from "@/components/decisions/frame"
import { cadenceQueue, factConfirmed, leaderName, sourceLabel, stalled, ESCALATE_AFTER_DAYS } from "@/lib/decisions/decision-shared"
import { CONVERSIONS, HIRE_DECISION_FACTS, HIRE_THRESHOLD_PCT } from "@/lib/decisions/seed-shared"
import { canSeeDecisions, loadDecisionViews, resolveNow } from "@/lib/decisions/server"
import { storeMode } from "@/lib/decisions/store"

export const metadata = { title: "Decision queue (preview)" }
export const dynamic = "force-dynamic"

export default async function DecisionQueuePage({ searchParams }: { searchParams: Promise<{ asOf?: string }> }) {
  const user = await requireUser()
  const allowed = canSeeDecisions(user)
  const { now, simulated } = resolveNow((await searchParams).asOf)
  const { views } = allowed ? await loadDecisionViews(user, now) : { views: [] }
  const groups = cadenceQueue(views)
  const stuck = stalled(views)
  const q = simulated ? `?asOf=${simulated}` : ""

  return (
    <DecisionsFrame
      user={user}
      allowed={allowed}
      active="/decisions"
      mode={storeMode()}
      simulated={simulated}
      title="Weekly decision queue"
      subtitle="Work through decisions, not status updates. Escalated and overdue first, then the oldest decide-by date, grouped by functional area."
    >
      {stuck.length > 0 && (
        <section aria-labelledby="stalled" className="flex flex-col gap-2 rounded-md border-2 border-destructive px-4 py-3">
          <h2 id="stalled" className="text-base font-semibold text-destructive">
            {stuck.length} stalled decision{stuck.length === 1 ? "" : "s"}
          </h2>
          <ul className="flex flex-col gap-1 text-sm leading-relaxed text-foreground">
            {stuck.map((v) => (
              <li key={v.id}>
                <Link href={`/decisions/${v.id}${q}`} className="font-medium underline">
                  {v.title}
                </Link>{" "}
                — {v.daysOverdue} day{v.daysOverdue === 1 ? "" : "s"} overdue · {v.ownerEmails.map(leaderName).join(", ")}
                {v.escalatedTo && " · escalated to Cosmin"}
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.map((g) => (
        <Section key={g.area} title={g.area}>
          <ol className="flex flex-col gap-2">
            {g.items.map((v) => (
              <li key={v.id}>
                <Link
                  href={`/decisions/${v.id}${q}`}
                  className="flex flex-col gap-2 rounded-md border border-border px-4 py-3 hover:bg-muted md:flex-row md:items-center md:justify-between"
                >
                  <div className="flex flex-col gap-1">
                    <span className="font-medium text-foreground">{v.title}</span>
                    <span className="text-sm text-muted-foreground">
                      {v.ownerEmails.map(leaderName).join(", ")}
                      {v.kind === "recurring" && ` · recurring (${v.recurrence})`}
                      {v.openSubItems.length > 0 && ` · ${v.openSubItems.length} open question${v.openSubItems.length === 1 ? "" : "s"}`}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    <span className={v.decideBy ? "text-foreground" : "text-muted-foreground"}>Decide by {fmtDate(v.decideBy)}</span>
                    <StatusPill status={v.status} />
                  </div>
                </Link>
              </li>
            ))}
          </ol>
        </Section>
      ))}
      {groups.length === 0 && allowed && <p className="text-sm text-muted-foreground">No open decisions.</p>}

      <Section
        title="How existing approvals become decisions"
        description={`Each approval below is raised as a decision with an owner and a decide-by date. Overdue decisions escalate to Cosmin after ${ESCALATE_AFTER_DAYS} days.`}
      >
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Today</th>
                <th className="px-3 py-2 font-medium">Becomes</th>
                <th className="px-3 py-2 font-medium">Owner(s)</th>
                <th className="px-3 py-2 font-medium">Trigger</th>
                <th className="px-3 py-2 font-medium">This week</th>
              </tr>
            </thead>
            <tbody>
              {CONVERSIONS.map((c) => (
                <tr key={c.from} className="border-t border-border align-top">
                  <td className="px-3 py-2 font-medium text-foreground">{c.from}</td>
                  <td className="px-3 py-2 text-foreground">{c.becomes}</td>
                  <td className="px-3 py-2 text-foreground">{c.owners.map(leaderName).join(", ")}</td>
                  <td className="px-3 py-2 text-foreground">{c.trigger}</td>
                  <td className="px-3 py-2 leading-relaxed text-muted-foreground">
                    <span className="font-medium text-foreground">{c.triggeredNow ? "Raised" : "Not raised"}</span> — {c.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-foreground">Hire call supporting data (conditional at {HIRE_THRESHOLD_PCT}% site utilisation)</h3>
          <ul className="flex flex-col gap-2">
            {HIRE_DECISION_FACTS.map((f) => (
              <li key={f.label} className="flex flex-col gap-1 rounded-md border border-border px-4 py-2 text-sm">
                <span className="text-foreground">
                  <span className="font-medium">{f.label}:</span> {f.value ?? <em className="text-muted-foreground">not known</em>}
                </span>
                <span className={factConfirmed(f) ? "text-xs text-muted-foreground" : "text-xs font-medium text-destructive"}>{sourceLabel(f.source)}</span>
              </li>
            ))}
          </ul>
        </div>
      </Section>
    </DecisionsFrame>
  )
}
