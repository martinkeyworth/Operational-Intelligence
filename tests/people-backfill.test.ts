import { test } from "node:test"
import assert from "node:assert/strict"
import { COSMIN_USER_ID, LELAND_ID, ROSSCO_USER_ID, deriveHistory, type RawBarber, type RawData } from "../lib/people/backfill-shared"

const leland = (managerUserId: string): RawBarber => ({
  id: LELAND_ID, name: "Leland Procter", siteId: 2, role: "Barber", active: false, isApprentice: false,
  barberPct: 40, splitSetAt: "2026-12-10", userId: "U-LELAND", managerUserId,
  startDate: null, apprenticeStartDate: "2025-11-01", leavingDate: null, createdAt: "2025-11-01",
})

const raw = (managerUserId: string): RawData => ({
  barbers: [leland(managerUserId)],
  users: [{ id: "U-LELAND", suspendedAt: "2026-09-20" }],
  payslips: [
    { id: 1, barberId: LELAND_ID, payDate: "2025-11-14", rate: 6.4, supersedesId: null, deletedAt: null },
    { id: 2, barberId: LELAND_ID, payDate: "2026-05-08", rate: 7.55, supersedesId: null, deletedAt: null },
  ],
  payRates: [],
})

test("Leland: employed-period payslips route to Cosmin even when his current manager is Rossco", () => {
  const d = deriveHistory(raw(ROSSCO_USER_ID))
  assert.deepEqual(d.routes.map((r) => r.managerUserId), [COSMIN_USER_ID, COSMIN_USER_ID])
  assert.ok(d.routes.every((r) => r.individualUnableReason), "suspended individual is unable, never substituted")
})

test("Leland: manager history is Cosmin then Rossco, with the move date not evidenced", () => {
  const mgr = deriveHistory(raw(ROSSCO_USER_ID)).attrs.filter((a) => a.attr === "managerId")
  assert.deepEqual(mgr.map((a) => a.value), [COSMIN_USER_ID, ROSSCO_USER_ID])
  assert.ok(mgr.every((a) => a.dateEvidenced === false))
})

test("Leland: the current-manager gap clears once barbers.manager_user_id is Rossco", () => {
  const gapFields = (m: string) => deriveHistory(raw(m)).gaps.filter((g) => g.barberId === LELAND_ID).map((g) => g.field)
  assert.ok(gapFields(COSMIN_USER_ID).includes("current manager field"))
  assert.ok(!gapFields(ROSSCO_USER_ID).includes("current manager field"))
})

test("backfill is deterministic, so re-running it adds nothing new", () => {
  assert.deepEqual(deriveHistory(raw(ROSSCO_USER_ID)), deriveHistory(raw(ROSSCO_USER_ID)))
})
