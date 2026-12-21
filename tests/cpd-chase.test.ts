import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ALL_CPD_KINDS,
  CPD_KINDS,
  detectCpdFindings,
  planCpdChase,
  routeCpdChase,
  allCpdRecipients,
  buildCpdDeliveryActions,
  CPD_CHASE_CC,
  CPD_DELIVERY_ACTIONS_FROM,
  type CpdFindingType,
  type CpdStage,
} from "../lib/cpd-chase-shared"
import { KIND_POLICY } from "../lib/ceo-chase-policy-shared"

const MARTIN = "martin@lessthanzerobarbers.com"
const RAVI = "ravi@lessthanzerobarbers.com"
const LUKE = "luke@lessthanzerobarbers.com"
const MARIO = "mario@lessthanzerobarbers.com"
const COSMIN = "cosmin@lessthanzerobarbers.com"
const JAKE = "jake@example.com"
const ROSSCO = "heyuprossco@gmail.com"

const types = Object.keys(CPD_KINDS) as CpdFindingType[]

test("every CPD kind is classified no-ceo in KIND_POLICY", () => {
  assert.equal(ALL_CPD_KINDS.length, 8)
  for (const k of ALL_CPD_KINDS) assert.equal(KIND_POLICY[k]?.decision, "no-ceo", k)
})

const stages: CpdStage[] = ["actor", "escalation"]

for (const t of types) {
  for (const stage of stages) {
    test(`${t}/${stage}: To = the person only, no Cc, no Bcc, never Martin`, () => {
      const r = routeCpdChase(stage, { actorEmail: JAKE })
      assert.deepEqual(r, { to: JAKE, cc: [], bcc: [] })
      assert.ok(!allCpdRecipients(r).includes(MARTIN))
    })
    test(`${t}/${stage}: manager is not a recipient (Mario/Rossco only as the person)`, () => {
      const r = routeCpdChase(stage, { actorEmail: ROSSCO })
      assert.deepEqual(allCpdRecipients(r), [ROSSCO])
      assert.ok(!allCpdRecipients(r).includes(MARIO))
    })
  }
}

test("same recipients at every stage", () => {
  assert.deepEqual(routeCpdChase("actor", { actorEmail: JAKE }), routeCpdChase("escalation", { actorEmail: JAKE }))
})

test("a leader who is the person is chased alone, no Cc", () => {
  assert.deepEqual(routeCpdChase("actor", { actorEmail: RAVI }), { to: RAVI, cc: [], bcc: [] })
  assert.deepEqual(routeCpdChase("actor", { actorEmail: "Cosmin@LessThanZeroBarbers.com" }), { to: COSMIN, cc: [], bcc: [] })
})

test("person with no email: To Luke only, no Cc, no Bcc", () => {
  assert.deepEqual(routeCpdChase("escalation", { actorEmail: null }), { to: LUKE, cc: [], bcc: [] })
  assert.deepEqual(routeCpdChase("actor", { actorEmail: null }), { to: LUKE, cc: [], bcc: [] })
})

test("Martin is never To or Cc, even as the person", () => {
  const r = routeCpdChase("actor", { actorEmail: MARTIN })
  assert.ok(!allCpdRecipients(r).includes(MARTIN))
  assert.ok(!CPD_CHASE_CC.includes(MARTIN))
})

const owners = {
  training: { userId: "u-ravi", email: RAVI, name: "Ravi Bhachoo" },
  hr: { userId: "u-luke", email: LUKE, name: "Luke Dilly" },
}
const finding = (type: CpdFindingType, extra = {}) => ({
  type,
  barberId: 17,
  name: "Jake",
  ref: `cpd:${type}:17`,
  detail: "Never reviewed",
  actorEmail: JAKE,
  managerEmail: COSMIN,
  ...extra,
})

test("delivery action: chase fired -> one action owned by BOTH Ravi and Luke, naming the person and need", () => {
  const a = buildCpdDeliveryActions(
    [{ finding: finding("plan-review-overdue"), firstChaseAt: new Date("2026-12-21T19:20:00Z"), lastChaseAt: new Date("2026-12-29T08:00:00Z") }],
    owners,
  )
  assert.equal(a.length, 1)
  assert.deepEqual(a[0].ownerUserIds, ["u-ravi", "u-luke"])
  assert.equal(a[0].key, "cpd-delivery:cpd:plan-review-overdue:17")
  assert.match(a[0].title, /Jake/)
  assert.match(a[0].title, /review/)
  assert.match(a[0].detail, /since 2026-12-21/)
  assert.equal(a[0].dueDate, "2027-01-05", "due = last chase + 7 days (next chase)")
})

test("delivery action: none before a chase fires, none for today's pre-change chases", () => {
  assert.equal(buildCpdDeliveryActions([{ finding: finding("plan-missing"), firstChaseAt: null, lastChaseAt: null }], owners).length, 0)
  const today = new Date("2026-12-21T19:20:00Z")
  assert.equal(buildCpdDeliveryActions([{ finding: finding("plan-missing"), firstChaseAt: today, lastChaseAt: today }], owners).length, 0)
  assert.ok(new Date(CPD_DELIVERY_ACTIONS_FROM) > today)
})

test("delivery action: covers every finding type", () => {
  const at = new Date("2026-12-22T08:00:00Z")
  const a = buildCpdDeliveryActions(types.map((t) => ({ finding: finding(t), firstChaseAt: at, lastChaseAt: at })), owners)
  assert.equal(a.length, types.length)
})

test("delivery action: never owned by Martin", () => {
  const at = new Date("2026-12-22T08:00:00Z")
  const a = buildCpdDeliveryActions(
    [{ finding: finding("plan-missing"), firstChaseAt: at, lastChaseAt: at }],
    { training: { userId: "u-martin", email: MARTIN, name: "Martin" }, hr: owners.hr },
  )
  assert.deepEqual(a[0].ownerUserIds, ["u-luke"])
})

const now = new Date("2026-12-21T09:00:00Z")
const person = (id: number, extra = {}) => ({ barberId: id, name: `P${id}`, email: `p${id}@x.com`, managerEmail: COSMIN, active: true, ...extra })

test("detection: missing plan, review overdue, action overdue, evidence missing", () => {
  const f = detectCpdFindings({
    now,
    people: [person(1), person(2), person(3), person(4, { active: false })],
    plans: [
      { barberId: 2, planId: 20, targetRole: "senior", lastReviewedAt: new Date("2026-10-06T00:00:00Z") },
      { barberId: 3, planId: 30, targetRole: "senior", lastReviewedAt: new Date("2026-12-02T00:00:00Z") },
    ],
    items: [
      { planId: 30, itemId: 1, title: "Fade course", status: "in_progress", targetDate: "2026-12-01", notes: null },
      { planId: 30, itemId: 2, title: "Colour", status: "complete", targetDate: null, notes: "" },
    ],
  })
  const got = f.map((x) => `${x.barberId}:${x.type}`).sort()
  assert.deepEqual(got, ["1:plan-missing", "2:plan-review-overdue", "3:action-overdue", "3:evidence-missing"])
})

test("the CEO's own plan is never a CPD finding (no chase to or about Martin)", () => {
  const f = detectCpdFindings({
    now,
    people: [person(14, { email: "Martin@lessthanzerobarbers.com" }), person(5)],
    plans: [],
    items: [],
  })
  assert.deepEqual(f.map((x) => x.barberId), [5])
})

test("review overdue is not raised in the first 7 days of the month (proposed grace)", () => {
  const f = detectCpdFindings({
    now: new Date("2026-12-05T09:00:00Z"),
    people: [person(2)],
    plans: [{ barberId: 2, planId: 20, targetRole: "senior", lastReviewedAt: null }],
    items: [],
  })
  assert.equal(f.length, 0)
})

test("cadence: actor first, escalate after 7 days, weekly re-chase", () => {
  const d = (s: string) => new Date(s)
  assert.deepEqual(planCpdChase({ firstActorChaseAt: null, lastActorChaseAt: null, lastEscalationAt: null }, now), ["actor"])
  assert.deepEqual(planCpdChase({ firstActorChaseAt: d("2026-12-18"), lastActorChaseAt: d("2026-12-18"), lastEscalationAt: null }, now), [])
  assert.deepEqual(planCpdChase({ firstActorChaseAt: d("2026-12-14"), lastActorChaseAt: d("2026-12-14"), lastEscalationAt: null }, now), ["actor", "escalation"])
  assert.deepEqual(planCpdChase({ firstActorChaseAt: d("2026-12-07"), lastActorChaseAt: d("2026-12-20"), lastEscalationAt: d("2026-12-19") }, now), [])
})
