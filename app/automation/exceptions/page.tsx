import Link from "next/link"
import { requireUser } from "@/lib/access"
import { canSeeExceptions, isHr, isCoo } from "@/lib/ownership-shared"
import { getExceptionLines, getRecentNudges, londonToday } from "@/lib/automation"
import { groupByOwner, NUDGE_MAX_PER_WEEK, NUDGE_MIN_GAP_HOURS } from "@/lib/exceptions-shared"
import { AutomationFrame, Section, Empty, fmtDate } from "@/components/automation/frame"

export const metadata = { title: "Daily exceptions" }

export default async function ExceptionsPage() {
  const user = await requireUser()
  const allowed = canSeeExceptions(user)
  const today = londonToday()
  const all = allowed ? await getExceptionLines(today) : []
  // Mario sees only his own group; HR and Cosmin see everyone.
  const mine = isHr(user) || isCoo(user) ? all : all.filter((l) => l.ownerEmail === user.email.toLowerCase())
  const groups = groupByOwner(mine, today)
  const nudges = allowed && (isHr(user) || isCoo(user)) ? await getRecentNudges() : []

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Daily exceptions"
      subtitle={`Item 8. Counts and ages only, grouped by owner. Nudges: at most one every ${NUDGE_MIN_GAP_HOURS}h and ${NUDGE_MAX_PER_WEEK} a week per person.`}
      reason="Daily exceptions are for HR, Cosmin and Mario."
    >
      {groups.length === 0 ? <Empty>No exceptions today.</Empty> : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {groups.map((g) => (
            <li key={g.ownerEmail} className="flex flex-col gap-2 rounded-md border border-border bg-card p-4">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">{g.ownerName}</span>
                <span className="text-sm text-muted-foreground">{g.total} open{g.oldestDays != null ? ` · oldest ${g.oldestDays}d` : ""}</span>
              </div>
              <ul className="flex flex-col gap-1 text-sm">
                {g.byKind.map((k) => (
                  <li key={k.kind} className="flex justify-between gap-2">
                    <Link href={k.href} className="underline">{k.label}</Link>
                    <span className="text-muted-foreground">{k.count}{k.oldestDays != null ? ` · ${k.oldestDays}d` : ""}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {nudges.length > 0 && (
        <Section title="Recent nudges">
          <ul className="flex flex-col gap-1 text-sm">
            {nudges.map((n) => <li key={n.id}>{n.recipient} · {n.nudgeKey} · {n.channel} · {fmtDate(n.sentAt)}</li>)}
          </ul>
        </Section>
      )}
    </AutomationFrame>
  )
}
