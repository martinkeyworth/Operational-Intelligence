import { requireUser } from "@/lib/access"
import { canReplayQueue, canSeeFeedHealth } from "@/lib/feeds/access-shared"
import { HEALTH_LABEL } from "@/lib/feeds/freshness-shared"
import { QUEUE_STATES } from "@/lib/feeds/intake-shared"
import { loadFeedsOverview } from "@/lib/feeds/loader"
import { feedById } from "@/lib/feeds/registry-shared"
import { FeedsFrame, Section, StatusPill, fmtTime } from "@/components/feeds/frame"
import { ReplayButton } from "@/components/feeds/forms"
import { previewWriteBlock } from "@/lib/payslip-schema"

export const metadata = { title: "Feed queue health" }
export const dynamic = "force-dynamic"

export default async function FeedQueuePage() {
  const user = await requireUser()
  const allowed = canSeeFeedHealth(user)
  const overview = allowed ? await loadFeedsOverview() : null
  const replay = canReplayQueue(user) && !previewWriteBlock()
  const unhealthy = (overview?.feeds ?? []).filter((s) => s.exception)

  return (
    <FeedsFrame
      user={user}
      allowed={allowed}
      active="/feeds/queue"
      title="Queue health"
      subtitle="Owned by Cosmin. Intake backlog, failures and every feed that is stale, failing or not connected."
    >
      <Section title="Intake queue">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {QUEUE_STATES.map((s) => (
            <li key={s} className="flex flex-col gap-1 rounded-md border border-border p-3">
              <span className="text-xs text-muted-foreground">{s}</span>
              <span className="font-mono text-xl font-semibold text-foreground">{overview?.queue.counts[s] ?? 0}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Failed and dead-letter items" description="Replay re-queues the original payload. Dedupe means a replay can never double-count a KPI.">
        {overview && overview.queue.problems.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {overview.queue.problems.map((q) => (
              <li key={q.id} className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex flex-col gap-1 text-sm">
                  <span className="font-medium text-foreground">#{q.id} · {feedById(q.source)?.label ?? q.source}</span>
                  <span className="text-muted-foreground">Received {fmtTime(q.receivedAt)} · {q.attempts} attempts{q.nextAttemptAt ? ` · next try ${fmtTime(q.nextAttemptAt)}` : ""}</span>
                  {q.lastError && <span className="text-destructive">{q.lastError}</span>}
                </div>
                <div className="flex items-center gap-3">
                  <StatusPill status={q.state} label={q.state} />
                  {replay && <ReplayButton queueId={q.id} />}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing failed.</p>
        )}
      </Section>

      <Section title="Feed exceptions" description="Each one is routed to the feed owner and to Cosmin.">
        {unhealthy.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {unhealthy.map((s) => (
              <li key={s.feed.id} className="flex flex-col gap-1 rounded-md border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-foreground">{s.exception!.detail}</span>
                <StatusPill status={s.health} label={HEALTH_LABEL[s.health]} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Every feed is healthy.</p>
        )}
      </Section>
    </FeedsFrame>
  )
}
