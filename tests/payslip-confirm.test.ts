import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  canConfirm,
  canWithdraw,
  confirmBadges,
  confirmStatus,
  matchSiteManagerNames,
  matchesConfirmFilter,
  payslipConfirmFindings,
  resolveIndividualConfirmer,
  resolveManagerConfirmer,
  tasksForUser,
  validateWithdrawReason,
  type CandidateUser,
  type ConfirmContext,
  type LiveConfirmation,
  type PayslipForFindings,
  type PersonFacts,
} from "../lib/payslip-confirm-shared"

const u = (id: string, name: string, eligible = true, ineligibleReason?: string): CandidateUser => ({
  id,
  name,
  eligible,
  ineligibleReason,
})

function ctx(over: Partial<ConfirmContext> = {}): ConfirmContext {
  const users = new Map<string, CandidateUser>(
    [
      u("martin", "Martin Wallis-Keyworth"),
      u("cosmin", "Cosmin"),
      u("luke", "Luke"),
      u("rossco", "Rossco McKay"),
      u("sitemgr", "Site Manager"),
      u("logan", "Logan"),
      u("gone", "Former Manager", false, "suspended"),
    ].map((x) => [x.id, x]),
  )
  return {
    users,
    siteManagersBySite: new Map([[1, ["sitemgr"]]]),
    hrFallbackUserIds: ["martin", "cosmin", "luke"],
    ...over,
  }
}

const person = (over: Partial<PersonFacts> = {}): PersonFacts => ({
  barberId: 10,
  name: "Logan",
  userId: "logan",
  loginSuspended: false,
  managerUserId: "rossco",
  siteId: 1,
  noManagerRequired: false,
  ...over,
})

const live = (side: "manager" | "individual", byUserId: string): LiveConfirmation => ({
  side,
  byUserId,
  byName: byUserId,
  basis: side === "manager" ? "manager" : "self",
  at: "2026-12-16T10:00:00Z",
  note: null,
})

// ---- Manager resolution ---------------------------------------------------

test("manager side uses the person's manager_id first", () => {
  const r = resolveManagerConfirmer(person(), ctx())
  assert.equal(r.kind, "assigned")
  assert.ok(r.kind === "assigned" && r.userId === "rossco" && r.basis === "manager")
})

test("no manager_id falls back to the site manager", () => {
  const r = resolveManagerConfirmer(person({ managerUserId: null }), ctx())
  assert.ok(r.kind === "assigned" && r.userId === "sitemgr" && r.basis === "site-manager")
})

test("inactive/suspended manager falls back to site manager, reason recorded", () => {
  const r = resolveManagerConfirmer(person({ managerUserId: "gone" }), ctx())
  assert.ok(r.kind === "assigned" && r.userId === "sitemgr")
  assert.ok(r.kind === "assigned" && r.skipped.some((s) => s.includes("suspended")))
})

test("no manager and no site manager falls back to HR in order Martin, Cosmin, Luke", () => {
  const p = person({ managerUserId: null, siteId: 99 })
  const a = resolveManagerConfirmer(p, ctx())
  assert.ok(a.kind === "assigned" && a.userId === "martin" && a.basis === "hr-fallback")
  const b = resolveManagerConfirmer(p, ctx({ hrFallbackUserIds: ["cosmin", "luke"] }))
  assert.ok(b.kind === "assigned" && b.userId === "cosmin")
  const c = resolveManagerConfirmer(p, ctx({ hrFallbackUserIds: ["luke"] }))
  assert.ok(c.kind === "assigned" && c.userId === "luke")
})

test("HR fallback skips the person themselves (no self-confirming the manager side)", () => {
  const p = person({ userId: "cosmin", name: "Cosmin", managerUserId: null, siteId: 99 })
  const r = resolveManagerConfirmer(p, ctx({ hrFallbackUserIds: ["cosmin", "luke"] }))
  assert.ok(r.kind === "assigned" && r.userId === "luke")
})

test("no eligible confirmer at all → unable to confirm — no manager", () => {
  const r = resolveManagerConfirmer(person({ managerUserId: null, siteId: 99 }), ctx({ hrFallbackUserIds: [] }))
  assert.equal(r.kind, "unable")
  assert.ok(r.kind === "unable" && r.reason === "Unable to confirm — no manager")
})

test("site manager names are matched from free text in written order", () => {
  const ids = matchSiteManagerNames("Cosmin / Rossco", [
    { id: "rossco", name: "Rossco McKay" },
    { id: "cosmin", name: "Cosmin" },
  ])
  assert.deepEqual(ids, ["cosmin", "rossco"])
})

// ---- Martin / top of hierarchy -------------------------------------------

test("top-of-hierarchy person needs individual confirmation only", () => {
  const p = person({ userId: "martin", name: "Martin Wallis-Keyworth", managerUserId: null, noManagerRequired: true })
  const m = resolveManagerConfirmer(p, ctx())
  assert.equal(m.kind, "not-required")
  const s = confirmStatus(m, resolveIndividualConfirmer(p, ctx()), [])
  assert.equal(s.manager.state, "not-required")
  assert.equal(s.individual.state, "pending")
  assert.deepEqual(
    confirmBadges(s).map((b) => b.label),
    ["Individual only", "Individual pending"],
  )
  const tasks = tasksForUser("martin", [
    { id: 1, personName: "Martin", taxYear: "2026/27", taxWeek: 30, payDate: "2026-10-30", status: s },
  ])
  assert.deepEqual(tasks.map((t) => t.side), ["individual"])
})

test("top-of-hierarchy is never flagged for the manager side", () => {
  const p = person({ userId: "martin", managerUserId: null, noManagerRequired: true })
  const s = confirmStatus(resolveManagerConfirmer(p, ctx()), resolveIndividualConfirmer(p, ctx()), [])
  const f = payslipConfirmFindings([slipForFindings(s)], "2027-03-01")
  assert.ok(f.every((x) => !x.dedupeKey.endsWith(":manager")))
  assert.equal(f.length, 1)
  assert.equal(f[0].kind, "payslip-individual-unconfirmed")
})

// ---- Individual side ------------------------------------------------------

test("no-login individual is unable, not forged", () => {
  const p = person({ userId: null, name: "Finlay Wattam" })
  const i = resolveIndividualConfirmer(p, ctx())
  assert.equal(i.kind, "unable")
  const s = confirmStatus(resolveManagerConfirmer(p, ctx()), i, [])
  assert.equal(s.individual.state, "unable")
})

test("suspended individual is unable with reason", () => {
  const i = resolveIndividualConfirmer(person({ loginSuspended: true }), ctx())
  assert.ok(i.kind === "unable" && i.reason.includes("suspended"))
})

// ---- No forging / double confirm -----------------------------------------

test("only the resolved confirmer can confirm each side; HR and others cannot", () => {
  const s = confirmStatus(resolveManagerConfirmer(person(), ctx()), resolveIndividualConfirmer(person(), ctx()), [])
  assert.equal(canConfirm("rossco", s.manager), true)
  assert.equal(canConfirm("logan", s.individual), true)
  for (const other of ["martin", "cosmin", "luke", "sitemgr"]) {
    assert.equal(canConfirm(other, s.manager), false, `${other} manager`)
    assert.equal(canConfirm(other, s.individual), false, `${other} individual`)
  }
  assert.equal(canConfirm("logan", s.manager), false)
  assert.equal(canConfirm("rossco", s.individual), false)
})

test("a confirmed side cannot be confirmed again", () => {
  const s = confirmStatus(resolveManagerConfirmer(person(), ctx()), resolveIndividualConfirmer(person(), ctx()), [
    live("manager", "rossco"),
  ])
  assert.equal(s.manager.state, "confirmed")
  assert.equal(canConfirm("rossco", s.manager), false)
})

test("migration enforces one live confirmation per side in the database", () => {
  const sql = readFileSync("scripts/stage-8-payslip-confirmation.sql", "utf8")
  assert.match(sql, /unique index[^;]*\(payslip_id, side\) where withdrawn_at is null/)
})

test("only the confirmer can withdraw, and only with a reason", () => {
  const s = confirmStatus(resolveManagerConfirmer(person(), ctx()), resolveIndividualConfirmer(person(), ctx()), [
    live("manager", "rossco"),
  ])
  assert.equal(canWithdraw("rossco", s.manager), true)
  assert.equal(canWithdraw("martin", s.manager), false)
  assert.equal(validateWithdrawReason("").ok, false)
  assert.equal(validateWithdrawReason("Wrong week").ok, true)
})

// ---- My actions -----------------------------------------------------------

test("My actions: manager + individual tasks created, cleared on confirm", () => {
  const m = resolveManagerConfirmer(person(), ctx())
  const i = resolveIndividualConfirmer(person(), ctx())
  const slip = (status = confirmStatus(m, i, [])) => ({
    id: 7,
    personName: "Logan",
    taxYear: "2026/27",
    taxWeek: 36,
    payDate: "2026-12-11",
    status,
  })
  const mgr = tasksForUser("rossco", [slip()])
  assert.equal(mgr.length, 1)
  assert.equal(mgr[0].title, "Confirm correct payment: Logan 2026/27 week 36")
  assert.equal(mgr[0].href, "/payslips/7")
  const ind = tasksForUser("logan", [slip()])
  assert.equal(ind[0].title, "Confirm receipt: 2026/27 week 36 payslip")
  assert.equal(tasksForUser("martin", [slip()]).length, 0)

  const after = confirmStatus(m, i, [live("manager", "rossco")])
  assert.equal(tasksForUser("rossco", [slip(after)]).length, 0)
  assert.equal(tasksForUser("logan", [slip(after)]).length, 1)
})

// ---- Badges / HR filter ---------------------------------------------------

test("badges and HR filter reflect status", () => {
  const m = resolveManagerConfirmer(person(), ctx())
  const i = resolveIndividualConfirmer(person(), ctx())
  const pending = confirmStatus(m, i, [])
  const half = confirmStatus(m, i, [live("manager", "rossco")])
  const done = confirmStatus(m, i, [live("manager", "rossco"), live("individual", "logan")])
  assert.deepEqual(confirmBadges(half).map((b) => b.label), ["Manager ✓", "Individual pending"])
  assert.equal(matchesConfirmFilter(pending, "manager-pending"), true)
  assert.equal(matchesConfirmFilter(half, "manager-pending"), false)
  assert.equal(matchesConfirmFilter(half, "individual-pending"), true)
  assert.equal(matchesConfirmFilter(half, "unconfirmed"), true)
  assert.equal(matchesConfirmFilter(done, "confirmed"), true)
  assert.equal(matchesConfirmFilter(pending, "all", "rossco"), true)
  assert.equal(matchesConfirmFilter(pending, "all", "cosmin"), false)
  const unable = confirmStatus(m, resolveIndividualConfirmer(person({ userId: null }), ctx()), [])
  assert.equal(matchesConfirmFilter(unable, "unable"), true)
})

// ---- Compliance -----------------------------------------------------------

function slipForFindings(status: ReturnType<typeof confirmStatus>, payDate = "2026-12-01"): PayslipForFindings {
  return {
    id: 7,
    barberId: 10,
    personName: "Logan",
    taxYear: "2026/27",
    taxWeek: 36,
    payDate,
    uploadedOn: "2026-12-01",
    status,
  }
}

test("compliance: pending sides flagged separately only once overdue", () => {
  const s = confirmStatus(resolveManagerConfirmer(person(), ctx()), resolveIndividualConfirmer(person(), ctx()), [])
  assert.equal(payslipConfirmFindings([slipForFindings(s)], "2026-12-05").length, 0)
  const f = payslipConfirmFindings([slipForFindings(s)], "2026-12-16")
  assert.deepEqual(f.map((x) => x.kind).sort(), ["payslip-individual-unconfirmed", "payslip-manager-unconfirmed"])
  assert.ok(f.every((x) => x.dueDate === "2026-12-08"))
})

test("compliance: unable cases flagged distinctly and immediately", () => {
  const p = person({ userId: null, managerUserId: null, siteId: 99 })
  const s = confirmStatus(
    resolveManagerConfirmer(p, ctx({ hrFallbackUserIds: [] })),
    resolveIndividualConfirmer(p, ctx()),
    [],
  )
  const f = payslipConfirmFindings([slipForFindings(s)], "2026-12-02")
  assert.equal(f.length, 2)
  assert.ok(f.every((x) => x.kind === "payslip-unable-to-confirm"))
  assert.ok(f.every((x) => x.raisedOn === "2026-12-01"), "unable items carry a clock basis")
  const later = payslipConfirmFindings([slipForFindings(s, "2026-12-05")], "2026-12-06")
  assert.ok(later.every((x) => x.raisedOn === "2026-12-05"), "later pay date wins")
})

test("compliance: confirmed sides are not flagged", () => {
  const s = confirmStatus(resolveManagerConfirmer(person(), ctx()), resolveIndividualConfirmer(person(), ctx()), [
    live("manager", "rossco"),
    live("individual", "logan"),
  ])
  assert.equal(payslipConfirmFindings([slipForFindings(s)], "2027-01-01").length, 0)
})

// ---- Starting state -------------------------------------------------------

test("existing payslips start unconfirmed: migration backfills no confirmations", () => {
  const sql = readFileSync("scripts/stage-8-payslip-confirmation.sql", "utf8")
  assert.doesNotMatch(sql, /insert\s+into\s+payslip_confirmations/i)
  assert.doesNotMatch(sql, /update\s+apprentice_payslips/i)
  assert.doesNotMatch(sql, /alter\s+table\s+apprentice_payslips/i)
})

test("a new payslip (manual add or import) with no confirmation rows is pending on both sides", () => {
  const s = confirmStatus(resolveManagerConfirmer(person(), ctx()), resolveIndividualConfirmer(person(), ctx()), [])
  assert.equal(s.manager.state, "pending")
  assert.equal(s.individual.state, "pending")
})
