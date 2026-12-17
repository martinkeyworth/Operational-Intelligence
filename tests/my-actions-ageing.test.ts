import { test } from "node:test"
import assert from "node:assert/strict"
import {
  personalFor,
  resolveSiteManagers,
  routePayslipTask,
  routeUnablePayslip,
  type Person,
  type RoutedItem,
  type RoutingDirectory,
} from "@/lib/routing/routing-shared"
import {
  ageOf,
  ageingExclusion,
  attachLinks,
  planAgeing,
  stampDates,
  escalationItems,
  type ActionRaidLink,
} from "@/lib/routing/ageing-shared"

// Synthetic people only.
const martin: Person = { userId: "u-martin", email: "martin@example.test", name: "Martin" }
const cosmin: Person = { userId: "u-cosmin", email: "cosmin@example.test", name: "Cosmin" }
const luke: Person = { userId: "u-luke", email: "luke@example.test", name: "Luke" }
const rossco: Person = { userId: "u-rossco", email: "rossco@example.test", name: "Rossco" }
const people = [martin, cosmin, luke, rossco]
const dir: RoutingDirectory = {
  ceo: martin,
  coo: cosmin,
  hr: luke,
  training: null,
  marketing: null,
  siteManagers: { 2: [rossco] },
  siteNames: { 2: "Cavendish" },
}

const item = (over: Partial<RoutedItem> = {}): RoutedItem => ({
  key: "submission:1:2026-12-05",
  category: "Takings",
  title: "Submit takings",
  detail: "",
  href: null,
  siteId: 2,
  ownerUserIds: [rossco.userId],
  ownerLabel: "Rossco",
  rule: "site-confirmation",
  reason: "Named site manager",
  unrouted: false,
  escalated: false,
  overdue: false,
  ...over,
})

test("CEO payslip receipt is oversight-only and never in Martin's personal list", () => {
  const r = routePayslipTask(
    { key: "k", side: "individual", payslipId: 41, title: "Confirm receipt of payslip", detail: "d", href: "/payslips/41", confirmerUserId: martin.userId },
    dir,
  )
  assert.equal(r.oversightOnly, true)
  assert.equal(r.rule, "payslip-ceo-oversight")
  assert.deepEqual(personalFor(martin.userId, [r], dir), [])
})

test("Non-CEO payslip individual side stays personal", () => {
  const r = routePayslipTask(
    { key: "k", side: "individual", payslipId: 7, title: "Confirm", detail: "d", href: "/payslips/7", confirmerUserId: rossco.userId },
    dir,
  )
  assert.equal(r.oversightOnly ?? false, false)
  assert.equal(personalFor(rossco.userId, [r], dir).length, 1)
})

test("Unconfirmable payslip side is oversight-only with no owner", () => {
  const r = routeUnablePayslip({ payslipId: 9, side: "individual", title: "t", detail: "no login", createdAt: "2026-12-01", dueDate: "2026-12-08" })
  assert.equal(r.oversightOnly, true)
  assert.deepEqual(r.ownerUserIds, [])
  assert.equal(personalFor(luke.userId, [r], dir).length, 0)
})

test("Strict site-manager resolution prefers structured ids; inactive id is unresolved", () => {
  const s = resolveSiteManagers([rossco.userId, "u-gone"], "Someone Else", people)
  assert.equal(s.basis, "structured")
  assert.deepEqual(s.people.map((p) => p.userId), [rossco.userId])
  assert.equal(s.unresolved.length, 1)
})

test("Name fallback never matches a partial first name", () => {
  const s = resolveSiteManagers(null, "Ross", people)
  assert.deepEqual(s.people, [])
})

test("Age: 4 days not outstanding, 5 days stage 1, 10 days stage 2", () => {
  const i = item({ dueDate: "2026-12-01" })
  assert.equal(ageOf(i, "2026-12-05")!.outstanding, false)
  assert.equal(ageOf(i, "2026-12-06")!.stage, 1)
  assert.equal(ageOf(i, "2026-12-11")!.stage, 2)
})

test("Oversight items cap at stage 1 (never escalate to the CEO)", () => {
  const i = item({ dueDate: "2026-11-01", oversightOnly: true })
  assert.equal(ageOf(i, "2026-12-17")!.stage, 1)
})

test("Created date is the clock when there is no due date; no dates means no age", () => {
  assert.equal(ageOf(item({ createdAt: "2026-12-10" }), "2026-12-17")!.basis, "created")
  assert.equal(ageOf(item(), "2026-12-17"), null)
})

test("stampDates gives weekly submissions a Monday due date", () => {
  const [s] = stampDates([item()], "2026-12-05")
  assert.equal(s.dueDate, "2026-12-07")
})

test("RAID items and escalation copies are excluded from ageing", () => {
  assert.ok(ageingExclusion(item({ key: "raid:12" })))
  assert.ok(ageingExclusion(item({ key: "x:escalation" })))
  assert.equal(ageingExclusion(item()), null)
})

const ctx = { people, dir, todayIso: "2026-12-17" }

test("Plan creates one RAID item for a 5+ day action and is idempotent with a link", () => {
  const i = item({ dueDate: "2026-12-10" })
  const first = planAgeing({ items: [i, i], links: [], raid: [], ctx })
  assert.equal(first.ops.filter((o) => o.op === "create").length, 1)
  const link: ActionRaidLink = { actionKey: i.key, raidItemId: 5, escalationLevel: 1, closedByActionAt: null }
  const again = planAgeing({ items: [i], links: [link], raid: [], ctx })
  assert.equal(again.ops.filter((o) => o.op === "create").length, 0)
})

test("Fresh actions (under 5 days) create nothing", () => {
  const r = planAgeing({ items: [item({ dueDate: "2026-12-15" })], links: [], raid: [], ctx })
  assert.equal(r.ops.filter((o) => o.op === "create").length, 0)
  assert.equal(r.aged.length, 0)
})

test("attachLinks adds the two-way RAID id only for open links", () => {
  const i = item()
  const open = attachLinks([i], [{ actionKey: i.key, raidItemId: 3, escalationLevel: 1, closedByActionAt: null }])
  assert.equal(open[0].raidItemId, 3)
  const closed = attachLinks([i], [{ actionKey: i.key, raidItemId: 3, escalationLevel: 1, closedByActionAt: "2026-12-16" }])
  assert.equal(closed[0].raidItemId, undefined)
})

test("Escalation items: none without a link; L2 item never targets an oversight subject", () => {
  const i = item({ dueDate: "2026-12-01" })
  const { aged } = planAgeing({ items: [i], links: [], raid: [], ctx })
  assert.equal(escalationItems(aged, [], dir).length, 0)
  const esc = escalationItems(aged, [{ actionKey: i.key, raidItemId: 8, escalationLevel: 2, closedByActionAt: null }], dir)
  assert.ok(esc.length >= 1)
  assert.ok(esc.every((e) => e.href === "/raid/8"))
})
