import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  PAY_TERMS_ANCHOR,
  PAY_TERMS_HREF,
  decidePayTermConfirm,
  pendingPayTermIds,
  splitPayTerms,
} from "../lib/pay-terms-shared"

// Synthetic fixtures shaped like the live case (ids/dates invented, no real data).
const TODAY = "2026-12-19"
const SELF = 100
const OTHER = 200
const supersededUnconfirmed = [
  { id: 11, barberId: SELF, effectiveFrom: "2026-12-10", acknowledgedAt: "2026-12-14T17:40:00Z" },
  { id: 12, barberId: SELF, effectiveFrom: "2026-10-27", acknowledgedAt: null },
  { id: 13, barberId: SELF, effectiveFrom: "2026-10-20", acknowledgedAt: null },
]

describe("pay terms to-do and card share one rule", () => {
  test("REGRESSION: superseded unconfirmed rows no longer raise an uncompletable to-do", () => {
    // Old rule: any unacknowledged row -> to-do. Card only offers current/next.
    const oldRuleWouldNag = supersededUnconfirmed.some((r) => !r.acknowledgedAt)
    assert.equal(oldRuleWouldNag, true)
    const { current, next } = splitPayTerms(supersededUnconfirmed, TODAY)
    assert.equal(current?.id, 11)
    assert.equal(next, null)
    assert.deepEqual(pendingPayTermIds(supersededUnconfirmed, TODAY), [])
  })

  test("REGRESSION: to-do link targets the card's real anchor", () => {
    assert.equal(PAY_TERMS_HREF, `/team#${PAY_TERMS_ANCHOR}`)
    const card = readFileSync(new URL("../components/my-pay-card.tsx", import.meta.url), "utf8")
    assert.match(card, /id=\{PAY_TERMS_ANCHOR\}/)
    const tasks = readFileSync(new URL("../lib/hr-tasks.ts", import.meta.url), "utf8")
    assert.match(tasks, /href: PAY_TERMS_HREF/)
    assert.doesNotMatch(tasks, /#my-pay/)
  })

  test("unconfirmed current terms raise the to-do and are what the card offers", () => {
    const rows = [{ id: 21, barberId: SELF, effectiveFrom: "2026-12-01", acknowledgedAt: null }]
    assert.deepEqual(pendingPayTermIds(rows, TODAY), [21])
    assert.equal(splitPayTerms(rows, TODAY).current?.id, 21)
  })

  test("an unconfirmed upcoming change counts; a confirmed one does not", () => {
    const rows = [
      { id: 31, barberId: SELF, effectiveFrom: "2026-12-01", acknowledgedAt: "2026-12-02" },
      { id: 32, barberId: SELF, effectiveFrom: "2027-01-05", acknowledgedAt: null },
      { id: 33, barberId: SELF, effectiveFrom: "2027-04-01", acknowledgedAt: null },
    ]
    // next = soonest future only, matching the card.
    assert.deepEqual(pendingPayTermIds(rows, TODAY), [32])
    rows[1].acknowledgedAt = "2026-12-19"
    assert.deepEqual(pendingPayTermIds(rows, TODAY), [])
  })

  test("no pay rows -> no to-do (e.g. a manager with no pay terms)", () => {
    assert.deepEqual(pendingPayTermIds([], TODAY), [])
  })
})

describe("confirm action decision", () => {
  const own = [{ id: 41, barberId: SELF, effectiveFrom: "2026-12-01", acknowledgedAt: null }]

  test("the employee can confirm their own current terms", () => {
    assert.deepEqual(decidePayTermConfirm(SELF, 41, own, TODAY), { ok: true, rateId: 41 })
  })

  test("cannot confirm another person's terms (id not in own rows)", () => {
    const d = decidePayTermConfirm(SELF, 99, own, TODAY)
    assert.equal(d.ok, false)
    assert.equal(!d.ok && d.reason, "not-yours")
  })

  test("a row belonging to someone else is rejected even if passed in", () => {
    const mixed = [...own, { id: 51, barberId: OTHER, effectiveFrom: "2026-12-01", acknowledgedAt: null }]
    const d = decidePayTermConfirm(SELF, 51, mixed, TODAY)
    assert.equal(!d.ok && d.reason, "not-yours")
  })

  test("no linked staff record is blocked", () => {
    const d = decidePayTermConfirm(null, 41, own, TODAY)
    assert.equal(!d.ok && d.reason, "no-staff-record")
  })

  test("invalid ids and already-confirmed/superseded rows are refused", () => {
    assert.equal((decidePayTermConfirm(SELF, Number.NaN, own, TODAY) as { reason: string }).reason, "invalid-id")
    assert.equal((decidePayTermConfirm(SELF, 11, supersededUnconfirmed, TODAY) as { reason: string }).reason, "already-confirmed")
    assert.equal((decidePayTermConfirm(SELF, 12, supersededUnconfirmed, TODAY) as { reason: string }).reason, "not-confirmable")
  })
})

describe("server wiring stays least-privilege", () => {
  const action = readFileSync(new URL("../app/team/pay-actions.ts", import.meta.url), "utf8")
  test("action requires a session and resolves the caller's own staff record", () => {
    assert.match(action, /await requireUser\(\)/)
    assert.match(action, /resolveBarberForUser\(\{ id: user\.id/)
  })
  test("action loads and updates only the caller's own rows", () => {
    assert.match(action, /\.where\(eq\(barberPayRates\.barberId, barber\.id\)\)/)
    assert.match(action, /eq\(barberPayRates\.barberId, barber!\.id\)/)
    assert.doesNotMatch(action, /formData\.get\("barberId"\)/)
  })
  test("Team Area still redirects users with no staff record and hides tasks in leadership preview", () => {
    const page = readFileSync(new URL("../app/team/page.tsx", import.meta.url), "utf8")
    assert.match(page, /const user = await requireUser\(\)/)
    assert.match(page, /redirect\(user\.canViewDashboard \? "\/admin\/team" : "\/no-access"\)/)
    assert.match(page, /\{!isPreview && <HrTasksCard tasks=\{hrTasks\} \/>\}/)
    assert.match(page, /<MyPayCard pay=\{myPay\} readOnly=\{isPreview\} \/>/)
  })
})
