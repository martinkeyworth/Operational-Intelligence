import Link from "next/link"
import { requireUser } from "@/lib/access"
import { canSeeItem, canSeeRaid, deriveCounts, escalationFor, isLive, RAID_TYPES, TYPE_LABEL, type RaidType } from "@/lib/raid/raid-shared"
import { loadRaid } from "@/lib/raid/store"
import { fmtDay, LevelText, RaidFrame, StatePill } from "@/components/raid/frame"
import { Section } from "@/components/feeds/frame"
import { cn } from "@/lib/utils"

export const metadata = { title: "RAID register" }
export const dynamic = "force-dynamic"

export default async function RaidPage({ searchParams }: { searchParams: Promise<{ type?: string; closed?: string }> }) {
  const user = await requireUser()
  const allowed = canSeeRaid(user)
  const sp = await searchParams
  const load = allowed ? await loadRaid() : { mode: "synthetic" as const, items: [], source: "" }
  const now = Date.now()
  const visible = load.items.filter((i) => canSeeItem(user, i))
  const counts = deriveCounts(visible, now, load.source)
  const type = RAID_TYPES.includes(sp.type as RaidType) ? (sp.type as RaidType) : null
  const showClosed = sp.closed === "1"
  const list = visible.filter((i) => (!type || i.type === type) && (showClosed || isLive(i)))
  const href = (t: RaidType | null, c = showClosed) => `/raid?${new URLSearchParams({ ...(t ? { type: t } : {}), ...(c ? { closed: "1" } : {}) })}`

  const stats = [
    { label: "Open", value: counts.open },
    { label: "Overdue", value: counts.overdue },
    { label: "Escalated", value: counts.escalated },
    { label: "Decisions pending", value: counts.decisionsPending },
    { label: "Retests due", value: counts.retestsDue },
  ]

  return (
    <RaidFrame user={user} allowed={allowed} active="/raid" mode={load.mode} title="RAID register" subtitle="Risks, assumptions, issues and dependencies. Counts are worked out from the items below; none are typed in.">
      <section aria-label="Summary" className="flex flex-col gap-2">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col gap-1 rounded-md border border-border p-3">
              <dt className="text-xs text-muted-foreground">{s.label}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-foreground">{s.value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          {RAID_TYPES.map((t) => `${TYPE_LABEL[t]}s ${counts.byType[t]}`).join(" · ")} · Source: {counts.source} · As of{" "}
          {new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" }).format(new Date(counts.asOf))}
        </p>
      </section>

      <Section title="Items">
        <div className="flex flex-wrap items-center gap-2">
          {[null, ...RAID_TYPES].map((t) => (
            <Link
              key={t ?? "all"}
              href={href(t)}
              aria-current={type === t ? "page" : undefined}
              className={cn("rounded-full border px-3 py-1 text-xs", type === t ? "border-foreground bg-foreground text-background" : "border-border text-foreground hover:bg-muted")}
            >
              {t ? `${TYPE_LABEL[t]}s` : "All"}
            </Link>
          ))}
          <Link href={href(type, !showClosed)} className="ml-auto text-xs text-muted-foreground underline">
            {showClosed ? "Hide closed and merged" : "Show closed and merged"}
          </Link>
        </div>
        {list.length === 0 ? (
          <p className="rounded-md border border-border p-4 text-sm text-muted-foreground">Nothing here.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {list.map((i) => {
              const esc = escalationFor(i, now)
              return (
                <li key={i.id}>
                  <Link href={`/raid/${i.id}`} className="flex flex-col gap-2 p-3 hover:bg-muted sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="text-sm font-medium text-foreground">
                        <span className="font-mono text-muted-foreground">{i.ref}</span> {i.title}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {i.ownerName} · due {fmtDay(i.dueDate)} · review {fmtDay(i.reviewDate)} · severity <LevelText level={i.severity} />
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {esc.level > 0 && <span className="text-xs font-medium text-destructive">{esc.label}</span>}
                      <StatePill state={i.state} />
                    </div>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </Section>
    </RaidFrame>
  )
}
