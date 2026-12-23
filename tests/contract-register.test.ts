import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  ascertainBreach,
  contractGaps,
  evidenceSummary,
  mergeContractUpdate,
  parseIntakeEntries,
  planContractActions,
  registerState,
  validateContractInput,
  type ContractInput,
  type SweepPerson,
} from "../lib/contracts/contract-register-shared"

const TODAY = "2026-12-23"
const base: ContractInput = {
  status: "on-file",
  contractType: "Contractor Contract",
  contractDate: "2022-10-01",
  driveUrl: null,
  splitPercent: null,
  fixedAmountPence: null,
  paymentFrequency: null,
  paymentDueDays: null,
  graceDays: null,
  noticePeriodDays: null,
  lateInterestTerms: null,
  note: null,
}
const person = (over: Partial<SweepPerson>): SweepPerson => ({
  barberId: 52,
  name: "Dan Boam",
  active: false,
  employmentType: "sublet",
  contract: { ...base, status: "missing", contractType: null, contractDate: null },
  ...over,
})

test("validation: status required, Drive link only on file, no future date, no invented terms", () => {
  assert.equal(validateContractInput({ status: "maybe" }, TODAY).ok, false)
  assert.equal(validateContractInput({ status: "missing", driveUrl: "https://drive.google.com/file/d/x" }, TODAY).ok, false)
  assert.equal(validateContractInput({ status: "on-file", contractDate: "2027-01-01" }, TODAY).ok, false)
  assert.equal(validateContractInput({ status: "on-file", driveUrl: "https://evil.example/x" }, TODAY).ok, false)
  const ok = validateContractInput({ status: "on-file", contractType: "Contractor Contract" }, TODAY)
  assert.ok(ok.ok)
  if (ok.ok) assert.equal(ok.value.splitPercent, null)
})

test("merge keeps unsent fields; marking Missing drops the Drive link", () => {
  const cur = { ...base, driveUrl: "https://drive.google.com/file/d/abc", splitPercent: 40 }
  const m = mergeContractUpdate(cur, { graceDays: 3 })
  assert.equal(m.splitPercent, 40)
  assert.equal(m.driveUrl, cur.driveUrl)
  assert.equal(mergeContractUpdate(cur, { status: "missing" }).driveUrl, null)
})

test("register state + gaps", () => {
  assert.equal(registerState(null), "not-recorded")
  assert.equal(registerState(base), "on-file-no-link")
  assert.equal(registerState({ ...base, driveUrl: "https://drive.google.com/x" }), "on-file")
  assert.ok(contractGaps(base, "self-employed").includes("Key terms not extracted yet"))
  assert.deepEqual(contractGaps(null, "employed"), [])
})

test("missing contract for sublet/self-employed raises one action; employed does not", () => {
  const ops = planContractActions([person({}), person({ barberId: 9, employmentType: "employed" })], [], TODAY)
  assert.equal(ops.length, 1)
  assert.equal(ops[0].kind, "create")
  if (ops[0].kind === "create") {
    assert.equal(ops[0].dueDate, "2026-12-30")
    assert.equal(ops[0].reraised, false)
  }
  assert.equal(planContractActions([person({})], [{ id: 1, barberId: 52, open: true }], TODAY).length, 0)
})

test("weekly sweep re-raises when an action was closed while still Missing", () => {
  const ops = planContractActions([person({})], [{ id: 1, barberId: 52, open: false }], TODAY)
  assert.equal(ops.length, 1)
  assert.ok(ops[0].kind === "create" && ops[0].reraised)
})

test("action closes only when On file WITH a Drive link", () => {
  const noLink = person({ contract: base })
  assert.equal(planContractActions([noLink], [{ id: 1, barberId: 52, open: true }], TODAY).length, 0)
  const linked = person({ contract: { ...base, driveUrl: "https://drive.google.com/x" } })
  const ops = planContractActions([linked], [{ id: 1, barberId: 52, open: true }], TODAY)
  assert.deepEqual(ops, [{ kind: "close", actionId: 1, barberId: 52, name: "Dan Boam" }])
})

test("breach ascertainment: not assessed without terms; potential only past due+grace", () => {
  assert.equal(ascertainBreach(6, base, [], TODAY).kind, "not-assessed")
  const c = { ...base, splitPercent: 40, paymentDueDays: 2, graceDays: 3 }
  const weeks = [
    { weekEnding: "2026-12-05", expectedPence: 10000, transferCompleted: false },
    { weekEnding: "2026-12-12", expectedPence: 5000, transferCompleted: true },
    { weekEnding: "2026-12-19", expectedPence: 8000, transferCompleted: false },
  ]
  const a = ascertainBreach(6, c, weeks, TODAY)
  assert.equal(a.kind, "potential")
  if (a.kind === "potential") {
    assert.equal(a.outstandingWeeks, 1)
    assert.equal(a.totalShortfallPence, 10000)
    assert.equal(a.flagKey, "6:2026-12-05")
    const s = evidenceSummary("Rossco", c, a)
    assert.match(s, /POTENTIAL breach/)
    assert.match(s, /not confirmed/)
    assert.match(s, /2026-12-05/)
  }
  assert.equal(ascertainBreach(6, c, weeks.map((w) => ({ ...w, transferCompleted: true })), TODAY).kind, "clear")
})

test("intake parser: requires source, rejects duplicates, only allows register fields", () => {
  assert.equal(parseIntakeEntries({ entries: [] }).ok, false)
  assert.equal(parseIntakeEntries({ entries: [{ barberId: 1 }] }).ok, false)
  assert.equal(parseIntakeEntries({ entries: [{ barberId: 1, source: "Drive" }, { barberId: 1, source: "Drive" }] }).ok, false)
  const r = parseIntakeEntries({ entries: [{ barberId: 1, source: "Drive check", status: "on-file", role: "Owner" }] })
  assert.ok(r.ok)
  if (r.ok) assert.deepEqual(Object.keys(r.entries[0].raw), ["status"])
})

test("breach code never confirms a breach or sends email", () => {
  const src = readFileSync("lib/contracts/contract-register.ts", "utf8")
  assert.doesNotMatch(src, /insert into breaches/i)
  assert.doesNotMatch(src, /placeBreach|sendEmail|resend/i)
})

test("initial register data matches the Drive check (no terms invented)", async () => {
  const src = readFileSync("scripts/contract-register-initial.ts", "utf8")
  for (const n of ["Ravi Bhachoo", "Luke Dilly", "Rossco McKay", "Cosmin Sustar", "Mario Karaj", "Rowan Stancer", "Dan Boam", "Scarlett Swann"])
    assert.ok(src.includes(n), n)
  assert.doesNotMatch(src, /splitPercent|fixedAmount|driveUrl:/)
})
