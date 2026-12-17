import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ATTESTATION_MISSING_MESSAGE,
  ATTESTATION_VERSION,
  SUBLET_MISSING_MESSAGE,
  attestationState,
  buildAttestation,
  canManagerApprove,
  checkAttestation,
  checkRoleConfirmation,
  checkSiteConfirmSubletting,
  decideHolidayRequest,
  entitlementDeductibleDates,
  fingerprint,
  invalidateOnChange,
  isClosureDay,
  parseSublettingInput,
  recognisedHolidayOn,
  recognisedOnWeekend,
  requiredRoles,
  roleConfirmKey,
  roleConfirmationsComplete,
  sublettingAudit,
  sublettingEntryFor,
} from "../lib/confirmation-rules-shared"
import { dedupe, personalFor, routeRoleConfirmations, routeSubmission, type RoutingDirectory } from "../lib/routing/routing-shared"
import { holidayBalance } from "../lib/holiday-shared"

const P = (userId: string, name: string) => ({ userId, name, email: `${userId}@x.test` })
const dir: RoutingDirectory = {
  ceo: P("martin", "Martin"),
  coo: P("cosmin", "Cosmin"),
  hr: P("luke", "Luke"),
  training: P("ravi", "Ravi"),
  marketing: P("mario", "Mario"),
  siteManagers: { 1: [P("cav-mgr", "Cav Manager")], 2: [] },
  siteNames: { 1: "F.AF Cavendish", 2: "Soresby" },
  people: [],
} as unknown as RoutingDirectory

// ---- 1. Cavendish subletting --------------------------------------------------

test("Cavendish confirmation is blocked when subletting is blank / not entered", () => {
  assert.deepEqual(parseSublettingInput(""), { ok: false, error: SUBLET_MISSING_MESSAGE })
  assert.deepEqual(parseSublettingInput("   "), { ok: false, error: SUBLET_MISSING_MESSAGE })
  assert.deepEqual(parseSublettingInput(null), { ok: false, error: SUBLET_MISSING_MESSAGE })
  assert.deepEqual(checkSiteConfirmSubletting("F.AF Cavendish", sublettingEntryFor(null)), { ok: false, error: SUBLET_MISSING_MESSAGE })
})

test("explicit 0 is allowed and recorded as 0, distinct from not entered", () => {
  assert.deepEqual(parseSublettingInput("0"), { ok: true, amount: 0 })
  const entry = sublettingEntryFor({ amount: "0" })
  assert.deepEqual(entry, { state: "entered", amount: 0 })
  assert.notDeepEqual(entry, sublettingEntryFor(null))
  assert.deepEqual(checkSiteConfirmSubletting("F.AF Cavendish", entry), { ok: true })
})

test("positive value allowed; bad input rejected; non-Cavendish sites unaffected", () => {
  assert.deepEqual(parseSublettingInput("950.50"), { ok: true, amount: 950.5 })
  assert.equal(checkSiteConfirmSubletting("F.AF Cavendish", sublettingEntryFor({ amount: "950.50" })).ok, true)
  assert.equal(parseSublettingInput("-5").ok, false)
  assert.equal(parseSublettingInput("abc").ok, false)
  assert.equal(parseSublettingInput("1.234").ok, false)
  assert.equal(checkSiteConfirmSubletting("Soresby", sublettingEntryFor(null)).ok, true)
})

test("subletting audit records first entry and each change, not unchanged re-saves", () => {
  const first = sublettingAudit({ state: "not-entered" }, 0, "2026-12-12", "Cav Manager")
  assert.equal(first?.action, "subletting-entered")
  assert.deepEqual(first?.detail, { weekEnding: "2026-12-12", before: null, after: 0, enteredBy: "Cav Manager" })
  const change = sublettingAudit({ state: "entered", amount: 0 }, 950, "2026-12-12", "Cav Manager")
  assert.equal(change?.action, "subletting-changed")
  assert.equal(change?.detail.before, 0)
  assert.equal(sublettingAudit({ state: "entered", amount: 950 }, 950, "2026-12-12", "X"), null)
})

test("Cavendish subletting routes to the site manager, unrouted goes to Cosmin, never Martin", () => {
  const r = routeSubmission({ key: "sublet-1", label: "Subletting", detail: "", href: null }, dir)
  assert.deepEqual(r.ownerUserIds, ["cav-mgr"])
  const u = routeSubmission({ key: "sublet-2", label: "Subletting", detail: "", href: null }, dir)
  assert.deepEqual(u.ownerUserIds, ["cosmin"])
  assert.equal(personalFor("martin", [r, u], dir).length, 0)
})

// ---- 2. Manager attestation ---------------------------------------------------

test("manager confirmation blocked without attestation or with stale wording", () => {
  assert.deepEqual(checkAttestation(null, ATTESTATION_VERSION), { ok: false, error: ATTESTATION_MISSING_MESSAGE })
  assert.deepEqual(checkAttestation("", ATTESTATION_VERSION), { ok: false, error: ATTESTATION_MISSING_MESSAGE })
  assert.equal(checkAttestation("on", "2020-old").ok, false)
  assert.deepEqual(checkAttestation("on", ATTESTATION_VERSION), { ok: true, version: ATTESTATION_VERSION })
})

const values = { takings: 1200.5, headcount: 4, subletting: 0 }
const att = buildAttestation({
  scope: "site-confirmation",
  recordKey: "site:1:2026-12-12",
  period: "w/e 2026-12-12",
  attestedByUserId: "cav-mgr",
  attestedByName: "Cav Manager",
  attestedAt: "2026-12-13T10:00:00Z",
  values,
})

test("attestation records version, text, who, when and the values covered", () => {
  assert.equal(att.version, ATTESTATION_VERSION)
  assert.match(att.text, /true and accurate/)
  assert.equal(att.attestedByUserId, "cav-mgr")
  assert.deepEqual(att.values, values)
  assert.equal(att.valuesFingerprint, fingerprint({ subletting: 0, headcount: 4, takings: 1200.5 }), "key order irrelevant")
  assert.deepEqual(attestationState(att, values), { state: "valid" })
  assert.deepEqual(attestationState(null, values), { state: "missing" })
})

test("changing a confirmed value forces re-attestation and is audited", () => {
  const next = { ...values, subletting: 950 }
  const st = attestationState(att, next)
  assert.equal(st.state, "stale")
  assert.deepEqual(st.state === "stale" && st.changed, ["subletting"])
  const inv = invalidateOnChange(att, next, "2026-12-14T09:00:00Z", "Cosmin")
  assert.ok(inv)
  assert.equal(inv.attestation.invalidatedAt, "2026-12-14T09:00:00Z")
  assert.equal(inv.audit.action, "attestation-invalidated")
  assert.deepEqual(inv.audit.detail.changed, ["subletting"])
  assert.equal(attestationState(inv.attestation, values).state, "stale", "reverting doesn't revive an invalidated attestation")
  assert.equal(invalidateOnChange(att, values, "x", "y"), null, "no change, no invalidation")
})

// ---- 3. Dual role -------------------------------------------------------------

const dual = { userId: "rossco", isBarberAtSite: true, isSiteManagerOf: true }

test("barber + site manager needs two separate confirmations, both required", () => {
  const req = requiredRoles(dual)
  assert.deepEqual(req, ["barber", "site-manager"])
  assert.notEqual(roleConfirmKey(2, "2026-12-12", "rossco", "barber"), roleConfirmKey(2, "2026-12-12", "rossco", "site-manager"))
  assert.equal(roleConfirmationsComplete("rossco", req, []).complete, false)
  const onlyBarber = roleConfirmationsComplete("rossco", req, [{ userId: "rossco", role: "barber", attested: false }])
  assert.deepEqual(onlyBarber.missing, ["site-manager"])
  const onlyMgr = roleConfirmationsComplete("rossco", req, [{ userId: "rossco", role: "site-manager", attested: true }])
  assert.deepEqual(onlyMgr.missing, ["barber"])
  const both = roleConfirmationsComplete("rossco", req, [
    { userId: "rossco", role: "barber", attested: false },
    { userId: "rossco", role: "site-manager", attested: true },
  ])
  assert.equal(both.complete, true)
})

test("manager-side confirmation still needs attestation; someone else's confirmation doesn't count", () => {
  const req = requiredRoles(dual)
  const unattested = roleConfirmationsComplete("rossco", req, [
    { userId: "rossco", role: "barber", attested: false },
    { userId: "rossco", role: "site-manager", attested: false },
  ])
  assert.deepEqual(unattested.unattested, ["site-manager"])
  assert.equal(unattested.complete, false)
  assert.equal(checkRoleConfirmation(req, "site-manager", false).ok, false)
  assert.equal(checkRoleConfirmation(["barber"], "site-manager", true).ok, false)
  const other = roleConfirmationsComplete("rossco", req, [{ userId: "cosmin", role: "site-manager", attested: true }])
  assert.deepEqual(other.missing, ["barber", "site-manager"])
})

test("My actions: two role-labelled items for the same person, dedupe doesn't collapse them", () => {
  const items = routeRoleConfirmations({
    userId: "rossco", personName: "Rossco", siteId: 2, siteName: "Soresby", weekEnding: "2026-12-12",
    isBarberAtSite: true, isSiteManagerOf: true, barberConfirmed: false, managerConfirmed: false,
  })
  const deduped = dedupe([...items, ...items])
  assert.equal(deduped.length, 2)
  assert.deepEqual(deduped.map((i) => i.roleLabel).sort(), ["As barber", "As site manager"])
  assert.ok(deduped.every((i) => i.ownerUserIds.length === 1 && i.ownerUserIds[0] === "rossco"))
  const afterBarber = routeRoleConfirmations({
    userId: "rossco", personName: "Rossco", siteId: 2, siteName: "Soresby", weekEnding: "2026-12-12",
    isBarberAtSite: true, isSiteManagerOf: true, barberConfirmed: true, managerConfirmed: false,
  })
  assert.deepEqual(afterBarber.map((i) => i.roleLabel), ["As site manager"])
  assert.equal(
    routeRoleConfirmations({ userId: "a", personName: "A", siteId: 2, siteName: "S", weekEnding: "w", isBarberAtSite: true, isSiteManagerOf: false, barberConfirmed: false, managerConfirmed: false }).length,
    0,
    "single-role people keep their existing actions only",
  )
})

// ---- 4. Holiday accrual -------------------------------------------------------

const balanceAt = (asOf: string) =>
  holidayBalance({
    year: 2026,
    asOf,
    employedFrom: "2026-01-01",
    leavingDate: null,
    contracted: { days: 5, source: "hr", assumption: null } as never,
    contractedHours: 40,
    carriedInHours: 0,
    bookedDays: [],
    workedHoursInYear: 0,
  })

test("holiday accrues over time from start date and contracted hours", () => {
  const feb = balanceAt("2026-01-31").accruedHours!
  const jul = balanceAt("2026-06-30").accruedHours!
  assert.ok(jul > feb * 5.5, `accrual grows (${feb} -> ${jul})`)
  assert.equal(balanceAt("2026-12-31").accruedHours, 224) // 5.6 wk x 40h, under the 28-day cap
})

test("request declined when accrued is insufficient, including pending reservations", () => {
  const accrued = balanceAt("2026-03-31").accruedHours! // ~56h
  const ok = decideHolidayRequest({ basis: "employed", accruedHours: accrued, carriedInHours: 0, takenHours: 8, approvedAheadHours: 8, pendingReservedHours: 0, requestedHours: 32 })
  assert.equal(ok.decision, "allow")
  const withPending = decideHolidayRequest({ basis: "employed", accruedHours: accrued, carriedInHours: 0, takenHours: 8, approvedAheadHours: 8, pendingReservedHours: 16, requestedHours: 32 })
  assert.equal(withPending.decision, "decline")
  assert.ok(withPending.figures)
  assert.deepEqual(
    Object.keys(withPending.figures!).sort(),
    ["accruedHours", "approvedAheadHours", "availableHours", "carriedInHours", "pendingReservedHours", "requestedHours", "takenHours"],
  )
  assert.match(withPending.reason, /Insufficient accrued holiday/)
  assert.equal(canManagerApprove(withPending).ok, false)
  assert.equal(canManagerApprove(ok).ok, true)
})

test("self-employed excluded; missing inputs can't be approved", () => {
  const se = decideHolidayRequest({ basis: "self-employed", accruedHours: 100, carriedInHours: 0, takenHours: 0, approvedAheadHours: 0, pendingReservedHours: 0, requestedHours: 8 })
  assert.equal(se.decision, "not-applicable")
  assert.equal(canManagerApprove(se).ok, false)
  const unknown = decideHolidayRequest({ basis: "employed", accruedHours: null, carriedInHours: 0, takenHours: 0, approvedAheadHours: 0, pendingReservedHours: 0, requestedHours: 8 })
  assert.equal(unknown.decision, "cannot-calculate")
  assert.equal(canManagerApprove(unknown).ok, false)
})

// ---- 5. Recognised holidays ---------------------------------------------------

test("only 25 Dec and 1 Jan are recognised; other bank holidays deduct from entitlement", () => {
  assert.equal(recognisedHolidayOn("2026-12-25"), "Christmas Day")
  assert.equal(recognisedHolidayOn("2027-01-01"), "New Year's Day")
  for (const bh of ["2026-12-26", "2026-12-28", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-08-31"])
    assert.equal(isClosureDay(bh), false, `${bh} is not a recognised holiday`)
  assert.deepEqual(
    entitlementDeductibleDates(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-28", "2027-01-01"]),
    ["2026-12-24", "2026-12-26", "2026-12-28"],
  )
})

test("weekend recognised holidays are surfaced, not substituted", () => {
  assert.deepEqual(recognisedOnWeekend(2027), [
    { date: "2027-12-25", name: "Christmas Day" },
    { date: "2027-01-01", name: "New Year's Day" },
  ].filter((r) => [0, 6].includes(new Date(`${r.date}T00:00:00Z`).getUTCDay())))
  assert.deepEqual(recognisedOnWeekend(2026), []) // 25 Dec 2026 Fri, 1 Jan 2026 Thu
})
