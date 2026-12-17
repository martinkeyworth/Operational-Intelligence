// Stage 12 — READ-ONLY audit of what lands in a user's "My actions".
// Runs the real loaders (no writes, no email) and prints JSON.
//   pnpm exec tsx --conditions=react-server scripts/stage-12-routing-audit.ts [email]
import { getAllUsers } from "@/lib/access"
import { getMyWork } from "@/lib/my-work"
import { getPendingHolidayApprovals } from "@/lib/team"
import { getLatestWeek } from "@/lib/data"
import { getSubmissionStatus } from "@/lib/submissions"

async function main() {
  const email = (process.argv[2] ?? "martin@lessthanzerobarbers.com").toLowerCase()
  const users = await getAllUsers()
  const user = users.find((u) => u.email.toLowerCase() === email)
  if (!user) throw new Error(`No user ${email}`)
  const work = await getMyWork(user)
  const isTeamAdmin = Boolean(user.isCompany && user.canViewDashboard)
  const holidays = await getPendingHolidayApprovals(user.id, isTeamAdmin)
  const week = await getLatestWeek()
  const status = week ? await getSubmissionStatus(week) : null
  if (process.argv.includes("--routed")) {
    const { loadRoutedItems } = await import("@/lib/routing/server")
    const { countsByOwner, oversightCounts, personalFor } = await import("@/lib/routing/routing-shared")
    const { items, people, dir } = await loadRoutedItems()
    const personal: Record<string, number> = {}
    for (const p of people) {
      const n = personalFor(p.userId, items, dir).length
      if (n) personal[p.name] = n
    }
    console.log(
      JSON.stringify(
        {
          week,
          myActionsTotalForUser: work.totalCount,
          routed: items.map((i) => ({ key: i.key, category: i.category, rule: i.rule, owner: i.unrouted ? i.ownerLabel : i.ownerUserIds.map((id) => people.find((p) => p.userId === id)?.name ?? id).join(" / "), reason: i.reason })),
          countsByOwner: countsByOwner(items, people),
          personalBadge: personal,
          oversight: oversightCounts(items),
        },
        null,
        2,
      ),
    )
    process.exit(0)
  }
  console.log(
    JSON.stringify(
      {
        user: { id: user.id, email: user.email, isOwner: user.isOwner, isHrLead: user.isHrLead },
        week,
        assigned: work.assigned.map((a) => ({ id: a.id, title: a.title })),
        watch: work.watch.map((a) => ({ id: a.id, title: a.title })),
        submissions: work.submissions,
        payslipTasks: work.payslipTasks,
        holidays: holidays.map((h) => ({ id: h.id, barber: h.barberName, start: h.startDate })),
        allOutstanding: status?.outstanding,
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
