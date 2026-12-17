import Link from "next/link"
import { requireUser } from "@/lib/access"
import { canSeeItem, canSeeRaid, CADENCE_DAYS, dayMs, isoDay, reviewCadence, type RaidItem } from "@/lib/raid/raid-shared"
import { loadRaid } from "@/lib/raid/store"
import { fmtDay, RaidFrame } from "@/components/raid/frame"
import { Section } from "@/components/feeds/frame"

export const metadata = { title: "RAID review cadence" }
export const dynamic = "force-dynamic"

function Group({ label, items }: { label: string; items: RaidItem[] }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">
        {label} ({items.length})
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">None</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {items.map((i) => (
            <li key={i.id}>
              <Link href={`/raid/${i.id}`} className="text-foreground underline-offset-2 hover:underline">
                <span className="font-mono text-muted-foreground">{i.ref}</span> {i.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default async function RaidReviewPage() {
  const user = await requireUser()
  const allowed = canSeeRaid(user)
  const load = allowed ? await loadRaid() : { mode: "synthetic" as const, items: [], source: "" }
  const now = Date.now()
  const weekEnd = isoDay(now + 6 * dayMs)
  const buckets = reviewCadence(load.items.filter((i) => canSeeItem(user, i)), now, weekEnd)
  return (
    <RaidFrame
      user={user}
      allowed={allowed}
      active="/raid/review"
      mode={load.mode}
      title="Review cadence"
      subtitle={`What each owner must review, retest, escalate or decide by ${fmtDay(weekEnd)} (overdue included). Retests run every ${CADENCE_DAYS.high} days for high/critical, ${CADENCE_DAYS.medium} for medium, ${CADENCE_DAYS.low} for low.`}
    >
      {buckets
        .filter((b) => b.review.length + b.retest.length + b.escalated.length + b.decisions.length > 0)
        .map((b) => (
          <Section key={b.area} title={b.owner} description={`Area: ${b.area}`}>
            <div className="grid gap-4 rounded-md border border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
              <Group label="Review due" items={b.review} />
              <Group label="Retest due" items={b.retest} />
              <Group label="Escalated" items={b.escalated} />
              <Group label="Decision due" items={b.decisions} />
            </div>
          </Section>
        ))}
    </RaidFrame>
  )
}
