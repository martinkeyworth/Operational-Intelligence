import { test } from "node:test"
import assert from "node:assert/strict"
import {
  CEO_ALLOWED_RULES,
  UNROUTED_QUEUE_LABEL,
  countsByOwner,
  dedupe,
  matchManagerName,
  oversight,
  oversightCounts,
  personalCount,
  personalFor,
  routeAreaItem,
  routeHoliday,
  routePayslipTask,
  routeSubmission,
  type Person,
  type RoutedItem,
  type RoutingDirectory,
} from "@/lib/routing/routing-shared"

// Synthetic people only (no production identities beyond role names).
const martin: Person = { userId: "u-martin", email: "martin@x", name: "Martin" }
const cosmin: Person = { userId: "u-cosmin", email: "cosmin@x", name: "Cosmin" }
const luke: Person = { userId: "u-luke", email: "luke@x", name: "Luke" }
const ravi: Person = { userId: "u-ravi", email: "ravi@x", name: "Ravi" }
const mario: Person = { userId: "u-mario", email: "mario@x", name: "Mario" }
const rossco: Person = { userId: "u-rossco", email: "rossco@x", name: "Rossco" }
const people = [martin, cosmin, luke, ravi, mario, rossco]

const dir: RoutingDirectory = {
  ceo: martin,
  coo: cosmin,
  hr: luke,
  training: ravi,
  marketing: mario,
  siteManagers: { 1: [rossco], 2: [cosmin, mario], 3: [] },
  siteNames: { 1: "Woodseats", 2: "Soresby", 3: "Cavendish" },
}

const sub = (key: string, label = key) => routeSubmission({ key, label, detail: "", href: null }, dir)
const hol = (id: number, managerUserId: string | null, extra: Partial<Parameters<typeof routeHoliday>[0]> = {}) =>
  routeHoliday(
    { id, barberName: `Barber ${id}`, barberUserId: `u-b${id}`, managerUserId, managerName: null, startDate: "2027-01-04", endDate: "2027-01-08", days: 5, ...extra },
    dir,
  )

/** Fixture reproducing Martin's 15 wrongly-assigned items: blanket weekly inputs + holidays. */
function martinsFifteen(): RoutedItem[] {
  return [
    sub("kpi-HR"), sub("kpi-Training"), sub("kpi-Marketing"),
    sub("training-1"), sub("training-2"),
    sub("confirm-1"), sub("confirm-2"), sub("confirm-3"),
    sub("takings-1"), sub("takings-2"),
    sub("sublet-1"),
    hol(11, rossco.userId), hol(12, cosmin.userId), hol(13, luke.userId), hol(14, null),
  ]
}

test("regression: Martin's 15 leave his My actions and land with correct owners", () => {
  const items = martinsFifteen()
  assert.equal(items.length, 15)
  assert.equal(personalCount(martin.userId, items, dir), 0)
  const counts = countsByOwner(items, people)
  assert.equal(counts.Martin, undefined)
  assert.equal(counts.Luke, 2) // HR KPI + Barber 13 holiday
  assert.equal(counts.Ravi, 3) // Training KPI + 2 training inputs
  assert.equal(counts.Mario, 3) // Marketing KPI + Soresby confirm + takings (named co-manager)
  assert.equal(counts.Rossco, 4) // Woodseats confirm/takings/sublet + Barber 11 holiday
  assert.equal(counts.Cosmin, 3) // Soresby confirm + takings + Barber 12 holiday
  assert.equal(counts[UNROUTED_QUEUE_LABEL], 2) // Cavendish (no manager) + Barber 14 (no manager)
})

test("no blanket 'review weekly inputs' item exists for the CEO", () => {
  const items = martinsFifteen()
  assert.ok(items.every((i) => !i.ownerUserIds.includes(martin.userId)))
})

test("training -> Ravi", () => {
  for (const k of ["kpi-Training", "training-3"]) {
    const r = sub(k)
    assert.deepEqual(r.ownerUserIds, [ravi.userId])
    assert.equal(r.rule, "training")
  }
})

test("site confirmation -> that site's manager; Cosmin only as named manager or unrouted", () => {
  assert.deepEqual(sub("confirm-1").ownerUserIds, [rossco.userId])
  assert.deepEqual(sub("confirm-2").ownerUserIds.sort(), [cosmin.userId, mario.userId].sort())
  const c = sub("confirm-3")
  assert.equal(c.unrouted, true)
  assert.match(c.reason, /No site manager named for Cavendish/)
})

test("takings -> site manager confirms, never Martin", () => {
  const t = sub("takings-1")
  assert.equal(t.rule, "takings")
  assert.deepEqual(t.ownerUserIds, [rossco.userId])
  assert.ok(!t.ownerUserIds.includes(martin.userId))
})

test("HR -> Luke (Cosmin oversight only)", () => {
  assert.deepEqual(sub("kpi-HR").ownerUserIds, [luke.userId])
  const [r] = routeAreaItem({ key: "hr-gap:1", category: "HR", title: "RTW missing", detail: "", href: null, siteId: null, area: "HR", ownerUserId: null, ownerName: null, escalationLevel: 0, overdue: false }, dir)
  assert.deepEqual(r.ownerUserIds, [luke.userId])
  assert.equal(r.rule, "area-owner")
})

test("marketing/customer -> Mario", () => {
  assert.deepEqual(sub("kpi-Marketing").ownerUserIds, [mario.userId])
  const [r] = routeAreaItem({ key: "cx:1", category: "Marketing", title: "Review reply", detail: "", href: null, siteId: null, area: "CustomerExperience", ownerUserId: null, ownerName: null, escalationLevel: 0, overdue: false }, dir)
  assert.deepEqual(r.ownerUserIds, [mario.userId])
})

test("holiday -> the person's manager; Martin only when he is the actual manager", () => {
  assert.deepEqual(hol(1, rossco.userId).ownerUserIds, [rossco.userId])
  const own = hol(2, martin.userId)
  assert.deepEqual(own.ownerUserIds, [martin.userId])
  assert.equal(personalCount(martin.userId, [own], dir), 1)
  assert.equal(hol(3, null).unrouted, true)
  assert.equal(hol(4, rossco.userId, { managerActive: false }).unrouted, true)
  assert.equal(hol(5, "u-b5", { barberUserId: "u-b5" }).unrouted, true)
})

test("payslips: individual + period manager (Leland -> Cosmin, individual unable never substituted)", () => {
  const mgr = routePayslipTask({ key: "p", side: "manager", payslipId: 501, title: "Confirm Leland payslip", detail: "", href: "/payslips/501", confirmerUserId: cosmin.userId })
  assert.equal(mgr.rule, "payslip-manager")
  assert.deepEqual(mgr.ownerUserIds, [cosmin.userId])
  // Leland has a suspended login: no individual task is generated, so none is routed to the manager.
  const items = [mgr]
  assert.equal(items.filter((i) => i.rule === "payslip-individual").length, 0)
  const ind = routePayslipTask({ key: "p", side: "individual", payslipId: 600, title: "Confirm my payslip", detail: "", href: "/payslips/600", confirmerUserId: martin.userId }, dir)
  assert.equal(ind.key === mgr.key, false)
  // Stage 13: the CEO's own payslip receipt is oversight-only, never a personal action.
  assert.equal(ind.oversightOnly, true)
  assert.equal(personalCount(martin.userId, [ind, mgr], dir), 0)
})

test("Martin's list: strategy decisions only, no escalations (own payslips are oversight)", () => {
  const items: RoutedItem[] = [
    routePayslipTask({ key: "p", side: "individual", payslipId: 9, title: "My payslip", detail: "", href: "/p", confirmerUserId: martin.userId }, dir),
    ...routeAreaItem({ key: "raid:1", category: "Action", title: "Overdue ops", detail: "", href: null, siteId: 1, area: "Ops", ownerUserId: rossco.userId, ownerName: "Rossco", escalationLevel: 2, overdue: true }, dir),
    ...routeAreaItem({ key: "raid:2", category: "Action", title: "Pricing decision", detail: "", href: null, siteId: null, area: "Strategy", ownerUserId: null, ownerName: null, escalationLevel: 0, overdue: false, ceoDecision: true }, dir),
    ...martinsFifteen(),
  ]
  const mine = personalFor(martin.userId, items, dir)
  assert.deepEqual(mine.map((i) => i.rule).sort(), ["strategy"])
  assert.ok(mine.every((i) => CEO_ALLOWED_RULES.includes(i.rule)))
})

test("CEO guard drops a mis-routed item even if it names Martin", () => {
  const bad: RoutedItem = { ...sub("kpi-HR"), ownerUserIds: [martin.userId] }
  assert.equal(personalCount(martin.userId, [bad], dir), 0)
})

test("escalation: owner -> Cosmin (COO) at every level, never Martin", () => {
  const base = { key: "raid:9", category: "Action" as const, title: "x", detail: "", href: null, siteId: 1, area: "Ops", ownerUserId: rossco.userId, ownerName: "Rossco", overdue: true }
  assert.equal(routeAreaItem({ ...base, escalationLevel: 0 }, dir).length, 1)
  const l1 = routeAreaItem({ ...base, escalationLevel: 1 }, dir)
  assert.deepEqual(l1.map((r) => r.ownerUserIds[0]), [rossco.userId, cosmin.userId])
  const l2 = routeAreaItem({ ...base, escalationLevel: 2 }, dir)
  assert.deepEqual(l2.map((r) => r.ownerUserIds[0]), [rossco.userId, cosmin.userId])
  assert.ok(l2.every((r) => !r.ownerUserIds.includes(martin.userId)))
})

test("visibility does not assign: oversight lists all, personal badges/digests do not", () => {
  const items = martinsFifteen()
  assert.equal(oversight(items).length, 15)
  assert.equal(oversightCounts(items).unrouted, 2)
  // Martin (CEO), Luke (HR), Cosmin (ops) can see all 15 but personally own only their routed share.
  assert.equal(personalCount(martin.userId, items, dir), 0)
  assert.equal(personalCount(luke.userId, items, dir), 2)
  assert.equal(personalCount(cosmin.userId, items, dir), 5) // 3 routed + 2 unrouted queue
  assert.equal(oversight(items, { ownerUserId: ravi.userId }).length, 3)
  assert.equal(oversight(items, { category: "Holiday" }).length, 4)
  assert.equal(oversight(items, { siteId: 1 }).length, 4) // confirm, takings, sublet, training-1
})

test("missing owner -> Cosmin's unrouted queue with reason, never Martin or HR", () => {
  const u = sub("mystery-thing")
  assert.equal(u.unrouted, true)
  assert.deepEqual(u.ownerUserIds, [cosmin.userId])
  assert.equal(u.ownerLabel, UNROUTED_QUEUE_LABEL)
  assert.match(u.reason, /Unmapped weekly input/)
  const noCoo = routeSubmission({ key: "confirm-3", label: "", detail: "", href: null }, { ...dir, coo: null })
  assert.ok(!noCoo.ownerUserIds.includes(martin.userId) && !noCoo.ownerUserIds.includes(luke.userId))
})

test("dedupe: one underlying item -> one action per confirmer across screens", () => {
  const a = sub("confirm-2")
  const merged = dedupe([a, { ...a }, { ...a, ownerUserIds: [mario.userId] }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].ownerUserIds.length, 2)
  assert.equal(personalCount(mario.userId, [a, a, a], dir), 1)
})

test("site manager name matching", () => {
  assert.deepEqual(matchManagerName("Cosmin / Mario", people).map((p) => p.name), ["Cosmin", "Mario"])
  assert.deepEqual(matchManagerName("", people), [])
})
