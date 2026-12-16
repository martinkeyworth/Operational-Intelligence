import Link from "next/link"
import { requireUser } from "@/lib/access"
import { canSeeAutomationHub, isHr, isCoo, isCustomerLoopOwner } from "@/lib/ownership-shared"
import { AutomationFrame } from "@/components/automation/frame"

export const metadata = { title: "Automation" }

const ITEMS: { n: number; href: string; title: string; owner: string; body: string; who: "hr" | "coo" | "hrcoo" | "mario" | "all" }[] = [
  { n: 1, href: "/automation/intake", title: "Payslip intake", owner: "HR", body: "Incoming payslip PDFs wait here for HR to approve before they become unconfirmed payslips.", who: "hr" },
  { n: 2, href: "/automation/week-close", title: "Weekly apprentice close", owner: "HR", body: "Per apprentice, per week: what is done and what still blocks the close.", who: "hr" },
  { n: 3, href: "/automation/evidence", title: "HMRC evidence pack", owner: "HR", body: "One download for a chosen person and period. Every export is audited.", who: "hr" },
  { n: 4, href: "/automation/rules", title: "Rule watch", owner: "HR", body: "GOV.UK changes become proposals. Nothing applies until HR approves.", who: "hr" },
  { n: 5, href: "/automation/access-review", title: "Monthly access review", owner: "HR", body: "Every login, role and site, with a keep, change or remove decision per person.", who: "hr" },
  { n: 6, href: "/automation/cadence", title: "Cadence proof", owner: "Cosmin", body: "When each governance meeting and check was due and when it happened.", who: "hrcoo" },
  { n: 7, href: "/automation/changes", title: "Change control", owner: "HR", body: "Register of changes with the publish checklist.", who: "hr" },
  { n: 8, href: "/automation/exceptions", title: "Daily exceptions", owner: "Everyone", body: "Only what is outstanding, grouped by who owns it.", who: "all" },
  { n: 9, href: "/automation/site-photos", title: "Site standards photos", owner: "Cosmin / HR", body: "Weekly photo evidence per site, reviewed and accepted or rejected.", who: "hrcoo" },
  { n: 10, href: "/automation/people", title: "People rhythm", owner: "HR + Cosmin", body: "1-2-1s, 360s, learning reviews and holiday in one view.", who: "hrcoo" },
  { n: 11, href: "/automation/customers", title: "Customer loop", owner: "Mario", body: "Booksy, Google and Wix reviews, enquiries and complaints, as facts.", who: "all" },
]

export default async function AutomationHub() {
  const user = await requireUser()
  const hr = isHr(user)
  const coo = isCoo(user)
  const visible = ITEMS.filter(
    (i) => i.who === "all" || (i.who === "hr" && hr) || (i.who === "hrcoo" && (hr || coo)) || (i.who === "mario" && isCustomerLoopOwner(user)),
  )
  return (
    <AutomationFrame
      user={user}
      allowed={canSeeAutomationHub(user)}
      title="Automation"
      subtitle="The jobs that used to rely on someone remembering. Each one has an owner, a due date and an audit trail."
      reason="Automation is for HR (Martin, Cosmin, Luke) and Mario's customer loop."
    >
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((i) => (
          <li key={i.href}>
            <Link
              href={i.href}
              className="flex h-full flex-col gap-2 rounded-md border border-border bg-card p-4 text-card-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">{i.title}</span>
                <span className="text-xs text-muted-foreground">Item {i.n} · {i.owner}</span>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">{i.body}</p>
            </Link>
          </li>
        ))}
      </ul>
    </AutomationFrame>
  )
}
