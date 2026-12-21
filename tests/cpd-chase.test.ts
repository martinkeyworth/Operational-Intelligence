import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ALL_CPD_KINDS,
  CPD_KINDS,
  detectCpdFindings,
  planCpdChase,
  routeCpdChase,
  type CpdFindingType,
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

for (const t of types) {
  test(`${t}: actor stage goes to the barber/apprentice only`, () => {
    assert.deepEqual(routeCpdChase("actor", { actorEmail: JAKE, managerEmail: COSMIN }), [JAKE])
  })
  test(`${t}: escalation = Ravi + Luke + manager (Cosmin as manager), never Martin`, () => {
    const r = routeCpdChase("escalation", { actorEmail: JAKE, managerEmail: COSMIN })
    assert.deepEqual(r.sort(), [COSMIN, LUKE, RAVI].sort())
    assert.ok(!r.includes(MARTIN))
  })
  test(`${t}: escalation includes Mario only when he is the manager`, () => {
    assert.deepEqual(routeCpdChase("escalation", { actorEmail: ROSSCO, managerEmail: MARIO }).sort(), [LUKE, MARIO, RAVI].sort())
    const notMario = routeCpdChase("escalation", { actorEmail: "logan@x.com", managerEmail: LUKE })
    assert.ok(!notMario.includes(MARIO))
    assert.ok(!notMario.includes(COSMIN), "Cosmin only as the person's manager")
  })
  test(`${t}: Martin is never a recipient (as manager or as actor)`, () => {
    assert.ok(!routeCpdChase("escalation", { actorEmail: "cosmin@lessthanzerobarbers.com", managerEmail: MARTIN }).includes(MARTIN))
    assert.deepEqual(routeCpdChase("actor", { actorEmail: MARTIN, managerEmail: null }), [])
  })
}

test("the actor is never their own escalation recipient", () => {
  assert.ok(!routeCpdChase("escalation", { actorEmail: RAVI, managerEmail: COSMIN }).includes(RAVI))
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
