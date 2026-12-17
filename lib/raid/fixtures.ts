// SYNTHETIC RAID examples for the preview only. Not real data: every title is
// prefixed "[Synthetic]" and every item is flagged `synthetic: true`.

import { AREA_OWNERS } from "../feeds/registry-shared"
import { dayMs, isoDay, newItem, type RaidDraft, type RaidItem } from "./raid-shared"

const base = (over: Partial<RaidDraft> & Pick<RaidDraft, "type" | "title" | "area">, nowMs: number): RaidDraft => {
  const owner = AREA_OWNERS[over.area]
  return {
    description: "Synthetic example to demonstrate the new RAID rules.",
    ownerName: owner.name,
    ownerEmail: owner.email,
    siteId: null,
    impact: "medium",
    severity: "medium",
    likelihood: over.type === "R" ? "medium" : null,
    dueDate: isoDay(nowMs + 21 * dayMs),
    reviewDate: isoDay(nowMs + 7 * dayMs),
    source: { kind: "review", detail: "Synthetic fixture" },
    links: {},
    nextAction: "Synthetic next action",
    decision: { needed: false },
    ...over,
    title: `[Synthetic] ${over.title}`,
  }
}

export function syntheticRaid(nowMs: number): RaidItem[] {
  const d = (n: number) => isoDay(nowMs + n * dayMs)
  const at = (n: number) => new Date(nowMs + n * dayMs).toISOString()
  const mk = (id: number, draft: RaidDraft, createdDaysAgo: number) => ({ ...newItem(draft, id, "Synthetic seed", nowMs - createdDaysAgo * dayMs), synthetic: true })

  const r1 = mk(1, base({ type: "R", area: "people", title: "Apprentice rota cover gap over New Year", impact: "high", severity: "high", likelihood: "high", reviewDate: d(-3), dueDate: d(4), nextAction: "Confirm cover with site managers" }, nowMs), 20)
  r1.state = "actioning"
  r1.nextRetestDate = d(-3)

  const a1 = mk(2, base({ type: "A", area: "customer", title: "Booksy reviews keep pace with bookings", reviewDate: d(-1), dueDate: d(10), nextAction: "Retest against December review count" }, nowMs), 40)
  a1.state = "monitoring"
  a1.retests = [
    { at: at(-14), actor: "Mario", result: "fail", evidence: "Review count flat for 2 weeks" },
    { at: at(-7), actor: "Mario", result: "fail", evidence: "Still flat" },
  ]
  a1.nextRetestDate = d(-1)

  const i1 = mk(3, base({
    type: "I", area: "ops", title: "Card terminal dropping at Woodseats", siteId: 3, severity: "high", impact: "high",
    decision: { needed: true, what: "Replace terminal or switch provider", by: "Cosmin", byDate: d(-2) }, reviewDate: d(1), dueDate: d(5), nextAction: "Get replacement quote",
  }, nowMs), 9)
  i1.state = "decision-pending"

  const dp1 = mk(4, base({ type: "D", area: "training", title: "Assessor availability for January cohort", links: { project: "January apprentice cohort" }, reviewDate: d(3), dueDate: d(14), nextAction: "Confirm assessor dates" }, nowMs), 5)
  dp1.state = "assessing"

  const i2 = mk(5, base({ type: "I", area: "customer", title: "Google reviews feed not connected", source: { kind: "feed", feedId: "google-business", exceptionKind: "not-connected" }, links: { kpiKey: "customer.google-rating" }, severity: "medium", nextAction: "Restore the Google reviews feed or enter the figure manually." }, nowMs), 2)

  const r2 = mk(6, base({ type: "R", area: "strategy", title: "Lease renewal terms at Cavendish", severity: "medium", impact: "high", likelihood: "low", reviewDate: d(6), dueDate: d(30), nextAction: "Agent to send heads of terms" }, nowMs), 12)
  r2.state = "monitoring"
  r2.retests = [{ at: at(-6), actor: "Martin", result: "pass", evidence: "Landlord confirmed intent to renew" }]
  r2.nextRetestDate = d(8)

  const closed = mk(7, base({ type: "I", area: "people", title: "Payslip import naming mismatch", reviewDate: d(-10), dueDate: d(-5), nextAction: "Fix importer row matching" }, nowMs), 25)
  closed.state = "closed"
  closed.actions = closed.actions.map((a) => ({ ...a, done: true }))
  closed.closure = { evidence: "Importer fixed; 39 payslips matched in test", residual: "Low: names still matched exactly", retestOutcome: null, at: at(-4), actor: "Luke" }
  closed.history.push({ at: at(-4), actor: "Luke", kind: "closed", from: "monitoring", to: "closed", reason: "Evidence recorded" })
  closed.nextRetestDate = null

  const merged = mk(8, base({ type: "R", area: "people", title: "Rota cover gap over New Year (apprentices)", nextAction: "Duplicate of R-001" }, nowMs), 18)
  merged.state = "merged"
  merged.mergedIntoId = 1
  merged.history.push({ at: at(-17), actor: "Luke", kind: "merged-into", from: "open", to: "merged", reason: "Merged into R-001: same gap" })
  r1.history.push({ at: at(-17), actor: "Luke", kind: "merged-in", reason: "R-008 merged in: same gap" })

  return [r1, a1, i1, dp1, i2, r2, closed, merged]
}
