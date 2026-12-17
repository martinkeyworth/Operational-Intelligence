import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ATTESTATION_MISSING_MESSAGE,
  ATTESTATION_TEXT,
  ATTESTATION_VERSION,
  buildAttestation,
  type Attestation,
  type AttestationScope,
} from "@/lib/confirmation-rules-shared"
import {
  TAKINGS_SELF_MESSAGE,
  checkTakingsManagerConfirm,
  holidayValues,
  isConfirmationComplete,
  payslipValues,
  planReattestation,
  reattestedAudit,
  routeTakingsManager,
  siteWeekValues,
  takingsConfirmers,
  takingsKey,
  takingsValues,
  type TakingsConfirmInput,
} from "@/lib/reattestation-shared"
import type { Person, RoutingDirectory } from "@/lib/routing/routing-shared"

// Synthetic people only.
const martin: Person = { userId: "u-martin", email: "martin@x", name: "Martin" }
const cosmin: Person = { userId: "u-cosmin", email: "cosmin@x", name: "Cosmin" }
const luke: Person = { userId: "u-luke", email: "luke@x", name: "Luke" }
const rossco: Person = { userId: "u-rossco", email: "rossco@x", name: "Rossco" }
const dir: RoutingDirectory = {
  ceo: martin,
  coo: cosmin,
  hr: luke,
  training: null,
  marketing: null,
  siteManagers: { 1: [rossco], 2: [] },
  siteNames: { 1: "Woodseats", 2: "Soresby" },
}
const nameOf = (id: string) => [martin, cosmin, luke, rossco].find((p) => p.userId === id)?.name ?? "Unknown"
const AT = "2026-12-17T10:00:00.000Z"
const LATER = "2026-12-17T12:00:00.000Z"

const attest = (scope: AttestationScope, recordKey: string, values: Attestation["values"]) =>
  buildAttestation({ scope, recordKey, period: "2026-12-12", attestedByUserId: rossco.userId, attestedByName: "Rossco", attestedAt: AT, values })

const takings = (over: Partial<Parameters<typeof takingsValues>[0]> = {}) =>
  takingsValues({ barberId: 7, weekEnding: "2026-12-12", cash: 200, card: 450.5, cashRent: 40, cardRent: 90, tips: 12, ...over })

const confirmIn = (over: Partial<TakingsConfirmInput> = {}): TakingsConfirmInput => ({
  ticked: "on",
  version: ATTESTATION_VERSION,
  confirmerUserId: rossco.userId,
  confirmerIsHr: false,
  barberUserId: "u-b7",
  managerUserId: rossco.userId,
  siteManagerUserIds: [rossco.userId],
  ceoUserId: martin.userId,
  takingsEntered: true,
  ...over,
})

// --- 1. Takings manager confirmation -----------------------------------------

test("takings: blocked without the true/accurate attestation", () => {
  const r = checkTakingsManagerConfirm(confirmIn({ ticked: null }))
  assert.equal(r.ok, false)
  assert.equal(!r.ok && r.error, ATTESTATION_MISSING_MESSAGE)
})

test("takings: blocked when attested under an old wording version", () => {
  assert.equal(checkTakingsManagerConfirm(confirmIn({ version: "2025-01-v0" })).ok, false)
})

test("takings: the barber's manager can confirm with the attestation ticked", () => {
  const r = checkTakingsManagerConfirm(confirmIn())
  assert.deepEqual(r, { ok: true, version: ATTESTATION_VERSION })
})

test("takings: someone other than the barber's manager cannot confirm", () => {
  const r = checkTakingsManagerConfirm(confirmIn({ confirmerUserId: luke.userId }))
  assert.equal(r.ok, false)
})

test("takings: dual-role barber/site-manager cannot confirm their own takings as manager", () => {
  const r = checkTakingsManagerConfirm(
    confirmIn({ barberUserId: rossco.userId, managerUserId: cosmin.userId, confirmerUserId: rossco.userId }),
  )
  assert.equal(!r.ok && r.error, TAKINGS_SELF_MESSAGE)
  // Their own manager confirms instead; the site-manager role is skipped for their own row.
  assert.deepEqual(takingsConfirmers({ barberUserId: rossco.userId, managerUserId: cosmin.userId, siteManagerUserIds: [rossco.userId], ceoUserId: martin.userId }), {
    userIds: [cosmin.userId],
    basis: "manager",
  })
})

test("takings: no confirmation before any takings are entered", () => {
  assert.equal(checkTakingsManagerConfirm(confirmIn({ takingsEntered: false })).ok, false)
})

test("takings: attestation records text, version, who, when and values covered", () => {
  const values = takings()
  const att = attest("takings-manager", takingsKey(7, "2026-12-12"), values)
  assert.equal(att.text, ATTESTATION_TEXT)
  assert.equal(att.version, ATTESTATION_VERSION)
  assert.equal(att.attestedByUserId, rossco.userId)
  assert.equal(att.attestedAt, AT)
  assert.equal(att.recordKey, "takings:7:2026-12-12")
  assert.deepEqual(att.values, { barberId: 7, weekEnding: "2026-12-12", cash: 200, card: 450.5, total: 650.5, cashRent: 40, cardRent: 90, tips: 12 })
  assert.ok(att.valuesFingerprint.length > 0)
  assert.equal(isConfirmationComplete(att, takings()), true)
})

test("takings: routed to the barber's manager, labelled As manager", () => {
  const item = routeTakingsManager(
    { barberId: 7, barberName: "Barber 7", barberUserId: "u-b7", managerUserId: rossco.userId, siteId: 1, weekEnding: "2026-12-12", attestation: null, current: takings() },
    dir,
    nameOf,
  )
  assert.ok(item)
  assert.deepEqual(item.ownerUserIds, [rossco.userId])
  assert.equal(item.roleLabel, "As manager")
  assert.match(item.title, /^Confirm takings/)
})

test("takings: CEO-managed barber falls to site manager, never the CEO", () => {
  const item = routeTakingsManager(
    { barberId: 8, barberName: "Barber 8", barberUserId: "u-b8", managerUserId: martin.userId, siteId: 1, weekEnding: "2026-12-12", attestation: null, current: takings({ barberId: 8 }) },
    dir,
    nameOf,
  )
  assert.ok(item)
  assert.ok(!item.ownerUserIds.includes(martin.userId))
  assert.deepEqual(item.ownerUserIds, [rossco.userId])
})

test("takings: nobody available goes to the unrouted queue with a reason", () => {
  const item = routeTakingsManager(
    { barberId: 9, barberName: "Barber 9", barberUserId: "u-b9", managerUserId: null, siteId: 2, weekEnding: "2026-12-12", attestation: null, current: takings({ barberId: 9 }) },
    dir,
    nameOf,
  )
  assert.ok(item?.unrouted)
  assert.ok(item?.reason)
})

test("takings: a valid attestation produces no My actions item", () => {
  const att = attest("takings-manager", takingsKey(7, "2026-12-12"), takings())
  const item = routeTakingsManager(
    { barberId: 7, barberName: "Barber 7", barberUserId: "u-b7", managerUserId: rossco.userId, siteId: 1, weekEnding: "2026-12-12", attestation: att, current: takings() },
    dir,
    nameOf,
  )
  assert.equal(item, null)
})

// --- 2. Live re-attestation --------------------------------------------------

type Covered = Record<string, string | number | boolean | null>
const cases: { name: string; scope: AttestationScope; key: string; before: Covered; after: Covered; field: string }[] = [
  {
    name: "site-week figures",
    scope: "site-confirmation",
    key: "site:1:2026-12-12",
    before: siteWeekValues({ siteId: 1, weekEnding: "2026-12-12", headcountConfirmed: 4, subletting: 300, takingsTotal: 2400 }),
    after: siteWeekValues({ siteId: 1, weekEnding: "2026-12-12", headcountConfirmed: 4, subletting: 300, takingsTotal: 2450 }),
    field: "takingsTotal",
  },
  {
    name: "subletting value",
    scope: "site-confirmation",
    key: "site:1:2026-12-12",
    before: siteWeekValues({ siteId: 1, weekEnding: "2026-12-12", headcountConfirmed: 4, subletting: 300, takingsTotal: 2400 }),
    after: siteWeekValues({ siteId: 1, weekEnding: "2026-12-12", headcountConfirmed: 4, subletting: 0, takingsTotal: 2400 }),
    field: "subletting",
  },
  {
    name: "takings",
    scope: "takings-manager",
    key: "takings:7:2026-12-12",
    before: takings(),
    after: takings({ card: 470.5 }),
    field: "card",
  },
  {
    name: "holiday dates",
    scope: "holiday-approval",
    key: "leave:88",
    before: holidayValues({ barberId: 7, startDate: "2027-01-04", endDate: "2027-01-08", days: 5, hours: 40 }),
    after: holidayValues({ barberId: 7, startDate: "2027-01-05", endDate: "2027-01-08", days: 4, hours: 32 }),
    field: "startDate",
  },
  {
    name: "holiday hours",
    scope: "holiday-approval",
    key: "leave:88",
    before: holidayValues({ barberId: 7, startDate: "2027-01-04", endDate: "2027-01-08", days: 5, hours: 40 }),
    after: holidayValues({ barberId: 7, startDate: "2027-01-04", endDate: "2027-01-08", days: 5, hours: 36 }),
    field: "hours",
  },
  {
    name: "payslip figures",
    scope: "payslip-manager",
    key: "payslip:41",
    before: payslipValues({ payslipId: 41, barberId: 7, payDate: "2026-12-11", grossPay: 128.91, netPay: 128.91, totalDeductions: 0, hoursPaid: 16 }),
    after: payslipValues({ payslipId: 41, barberId: 7, payDate: "2026-12-11", grossPay: 140, netPay: 140, totalDeductions: 0, hoursPaid: 16 }),
    field: "grossPay",
  },
]

for (const c of cases) {
  test(`re-attestation: changing ${c.name} invalidates and requires re-attestation`, () => {
    const att = attest(c.scope, c.key, c.before)
    assert.equal(isConfirmationComplete(att, c.before), true)

    // Even before the write hook runs, the changed values make it incomplete.
    assert.equal(isConfirmationComplete(att, c.after), false)

    const plan = planReattestation(att, c.after, LATER, "Luke")
    assert.ok(plan, "a plan is produced")
    assert.ok(plan.changed.includes(c.field))
    assert.equal(plan.attestation.invalidatedAt, LATER)
    // Stays stale even if the values are later put back: a fresh attestation is needed.
    assert.equal(isConfirmationComplete(plan.attestation, c.before), false)

    // Audit: the change itself, then the invalidation.
    assert.deepEqual(plan.audits.map((a) => a.action), ["value-changed", "attestation-invalidated"])
    const detail = plan.audits[0].detail as { before: Record<string, unknown>; after: Record<string, unknown> }
    assert.equal(detail.before[c.field], c.before[c.field])
    assert.equal(detail.after[c.field], c.after[c.field])

    // Re-attesting against the new values completes it again and is audit-logged.
    const fresh = attest(c.scope, c.key, c.after)
    assert.equal(isConfirmationComplete(fresh, c.after), true)
    const re = reattestedAudit(plan.attestation, fresh)
    assert.equal(re?.action, "re-attested")
    assert.ok(re?.detail.changed.includes(c.field))
  })

  test(`re-attestation: unchanged ${c.name} values do not invalidate`, () => {
    const att = attest(c.scope, c.key, c.before)
    assert.equal(planReattestation(att, { ...c.before }, LATER, "Luke"), null)
    assert.equal(isConfirmationComplete(att, { ...c.before }), true)
  })
}

test("re-attestation: equivalent numeric formats are not a change", () => {
  const att = attest("takings-manager", "takings:7:2026-12-12", takings())
  assert.equal(planReattestation(att, takings({ cash: "200.00", card: "450.50" }), LATER, "Luke"), null)
})

test("re-attestation: no live attestation means nothing to invalidate", () => {
  assert.equal(planReattestation(null, takings(), LATER, "Luke"), null)
})

test("re-attestation: an already-invalidated attestation is not invalidated twice", () => {
  const att = attest("takings-manager", "takings:7:2026-12-12", takings())
  const first = planReattestation(att, takings({ card: 470.5 }), LATER, "Luke")
  assert.ok(first)
  assert.equal(planReattestation(first.attestation, takings({ card: 480 }), LATER, "Luke"), null)
})

test("re-attestation: a stale takings attestation reappears in My actions as Re-confirm", () => {
  const att = attest("takings-manager", "takings:7:2026-12-12", takings())
  const item = routeTakingsManager(
    { barberId: 7, barberName: "Barber 7", barberUserId: "u-b7", managerUserId: rossco.userId, siteId: 1, weekEnding: "2026-12-12", attestation: att, current: takings({ card: 470.5 }) },
    dir,
    nameOf,
  )
  assert.ok(item)
  assert.match(item.title, /^Re-confirm takings/)
  assert.match(item.detail, /card/)
  assert.deepEqual(item.ownerUserIds, [rossco.userId])
})
