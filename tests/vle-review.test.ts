import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  FLAG_LABEL,
  buildVleChaseEmail,
  buildVleSummaryEmail,
  entryRefusal,
  expectedByFor,
  flagsFor,
  monthFlag,
  parseVleSubmission,
  personSummary,
  planVleChases,
  shouldSendSummary,
  type ApprenticeRecord,
  type VleCheck,
} from "@/lib/vle/vle-review-shared"
import { KIND_POLICY } from "@/lib/ceo-chase-policy-shared"
import { CRON_REGISTER } from "@/lib/cron-register-shared"

const person = (o: Partial<ApprenticeRecord> = {}): ApprenticeRecord => ({
  barberId: 17,
  name: "Jake Wright",
  isApprentice: true,
  active: true,
  leavingDate: null,
  apprenticeStartDate: "2026-10-26",
  loginEmail: "jake@example.com",
  ...o,
})

let nextId = 1
const check = (o: Partial<VleCheck>): VleCheck => ({
  id: nextId++,
  barberId: 17,
  month: "2026-12",
  checkDate: "2026-12-24",
  reviewNumber: 1,
  reviewStatus: "approved",
  vleStatus: null,
  onBreak: false,
  source: "VLE review check via Martin's Muse",
  sourceNote: null,
  submissionId: "sub-000001",
  submittedBy: "Martin's Muse",
  recordedAt: "2026-12-24T12:00:00Z",
  ...o,
})

test("month M is expected by the 7th of M+1 (monthly in arrears)", () => {
  assert.equal(expectedByFor("2026-12"), "2027-01-07")
  assert.equal(monthFlag([], "2026-12", "2027-01-07").state, "not-yet-due")
  assert.equal(monthFlag([], "2026-12", "2027-01-08").state, "missing")
})

test("confirmed only when the review number advanced and is approved", () => {
  const nov = check({ month: "2026-11", reviewNumber: 5, reviewStatus: "approved", checkDate: "2026-11-30" })
  assert.equal(monthFlag([nov, check({ reviewNumber: 6, reviewStatus: "approved" })], "2026-12", "2027-01-10").state, "confirmed")
  assert.equal(monthFlag([nov, check({ reviewNumber: 5, reviewStatus: "approved" })], "2026-12", "2027-01-10").state, "due")
  assert.equal(monthFlag([nov, check({ reviewNumber: 6, reviewStatus: "pending" })], "2026-12", "2027-01-10").state, "due")
  assert.equal(FLAG_LABEL.confirmed, "Confirmed with training provider")
  assert.equal(FLAG_LABEL.due, "Due / not confirmed")
})

test("evidence is review number + status + check date; never a VLE date", () => {
  const f = monthFlag([check({ reviewNumber: 6, reviewStatus: "pending" })], "2026-12", "2026-12-24")
  assert.equal(f.evidence, "Review 6 · Pending · checked 24 Dec 2026")
})

test("Jake (not passed signup) = Awaiting VLE signup and is never chased", () => {
  const checks = [check({ reviewNumber: null, reviewStatus: "not-signed-up", vleStatus: "Not passed signup" })]
  const f = monthFlag(checks, "2026-12", "2027-02-01")
  assert.equal(f.state, "awaiting-signup")
  assert.equal(f.evidence, 'No review yet · Not passed signup · checked 24 Dec 2026')
  assert.equal(personSummary(person(), checks, "2027-02-01").state, "awaiting-signup")
  assert.deepEqual(planVleChases({ people: [person()], checks, prior: [], today: "2027-02-01" }), [])
})

test("agreed break pauses chases while the latest check says so", () => {
  const checks = [check({ reviewNumber: 4, reviewStatus: "approved", vleStatus: "Agreed break", onBreak: true })]
  assert.equal(personSummary(person(), checks, "2027-02-10").state, "on-break")
  assert.deepEqual(planVleChases({ people: [person()], checks, prior: [], today: "2027-02-10" }), [])
})

test("missing / due months after the deadline chase the apprentice, weekly re-chase", () => {
  const checks = [check({ reviewNumber: 6, reviewStatus: "pending" })]
  const p = person({ barberId: 17 })
  const first = planVleChases({ people: [p], checks, prior: [], today: "2027-01-08" })
  assert.equal(first[0].decision, "send")
  assert.deepEqual(first[0].months, ["2026-12"])
  const wait = planVleChases({ people: [p], checks, prior: [{ barberId: 17, at: "2027-01-08T08:00:00Z" }], today: "2027-01-14" })
  assert.equal(wait[0].decision, "wait")
  const again = planVleChases({ people: [p], checks, prior: [{ barberId: 17, at: "2027-01-08T08:00:00Z" }], today: "2027-01-15" })
  assert.equal(again[0].decision, "send")
  const before = planVleChases({ people: [p], checks, prior: [], today: "2027-01-07" })
  assert.deepEqual(before, [])
})

test("no login email -> not chased, listed for Ravi; summary weekly", () => {
  const plan = planVleChases({ people: [person({ loginEmail: null })], checks: [], prior: [], today: "2027-01-08" })
  assert.equal(plan[0].decision, "no-email")
  assert.equal(shouldSendSummary(plan, null, "2027-01-08"), true)
  assert.equal(shouldSendSummary(plan, "2027-01-08", "2027-01-10"), false)
  assert.equal(shouldSendSummary([], null, "2027-01-08"), false)
})

test("scope: only current apprentices on the app record; leavers keep history, get no new flags", () => {
  const today = "2026-12-24"
  assert.equal(entryRefusal(person({ isApprentice: false }), today)?.includes("never creates apprentice status"), true)
  assert.match(entryRefusal(person({ active: false }), today) ?? "", /inactive/)
  assert.match(entryRefusal(person({ leavingDate: "2026-12-01" }), today) ?? "", /leaving date/)
  assert.equal(entryRefusal(person(), today), null)
  assert.equal(entryRefusal(undefined, today), "No person with that id.")

  const left = person({ active: false })
  assert.deepEqual(flagsFor(left, [], "2027-03-01"), [])
  const hist = flagsFor(left, [check({ reviewNumber: 3 })], "2027-03-01")
  assert.deepEqual(hist.map((f) => f.month), ["2026-12"])
  assert.equal(personSummary(left, [], "2027-03-01").state, "not-in-scope")
  assert.deepEqual(planVleChases({ people: [left], checks: [], prior: [], today: "2027-03-01" }), [])
})

test("current apprentice gets a flag for every month from the start month (never before Dec 2026)", () => {
  const f = flagsFor(person(), [], "2027-02-10")
  assert.deepEqual(f.map((x) => [x.month, x.state]), [
    ["2027-02", "not-yet-due"],
    ["2027-01", "missing"],
    ["2026-12", "missing"],
  ])
})

test("intake payload validation", () => {
  const today = "2026-12-24"
  const ok = parseVleSubmission(
    {
      submissionId: "vle-check-2026-12-24",
      checkDate: "2026-12-24",
      sourceNote: "VLE check by Martin's Muse, 24 Dec 2026",
      entries: [
        { barberId: 17, reviewNumber: null, reviewStatus: "not-signed-up", vleStatus: "Not passed signup" },
        { barberId: 9, reviewNumber: 6, reviewStatus: "pending" },
        { barberId: 5, reviewNumber: 4, reviewStatus: "approved", vleStatus: "Agreed break" },
      ],
    },
    today,
  )
  assert.ok(ok.ok)
  if (ok.ok) {
    assert.equal(ok.value.entries[0].month, "2026-12")
    assert.equal(ok.value.entries[2].onBreak, true)
  }
  const bad = (b: Record<string, unknown>) => {
    const r = parseVleSubmission({ submissionId: "abcdef", checkDate: "2026-12-24", entries: [{ barberId: 17, reviewNumber: 1, reviewStatus: "approved" }], ...b }, today)
    return r.ok ? null : r.error
  }
  assert.match(bad({ checkDate: "2026-12-25" }) ?? "", /future/)
  assert.match(bad({ submissionId: "x" }) ?? "", /submissionId/)
  assert.match(bad({ entries: [{ barberId: 17, reviewNumber: null, reviewStatus: "approved" }] }) ?? "", /reviewNumber/)
  assert.match(bad({ entries: [{ barberId: 17, reviewNumber: 2, reviewStatus: "not-signed-up" }] }) ?? "", /null/)
  assert.match(bad({ entries: [{ barberId: 17, reviewNumber: 2, reviewStatus: "done" }] }) ?? "", /reviewStatus/)
  assert.match(bad({ entries: [{ barberId: 17, month: "2026-10", reviewNumber: 2, reviewStatus: "approved" }] }) ?? "", /month/)
  assert.match(bad({ entries: [{ barberId: 17, month: "2027-01", reviewNumber: 2, reviewStatus: "approved" }] }) ?? "", /month/)
  assert.equal(parseVleSubmission({ submissionId: "abcdef", checkDate: "2027-01-05", entries: [{ barberId: 17, month: "2026-12", reviewNumber: 2, reviewStatus: "approved" }] }, "2027-01-05").ok, true)
})

test("emails: From LTZ HR, Reply-To training@, never Martin; kinds classified", () => {
  const c = buildVleChaseEmail("Aiden Hodgson", ["2026-12"])
  assert.equal(c.from, "LTZ HR <noreply@theltzgroup.com>")
  assert.equal(c.replyTo, "training@lessthanzerobarbers.com")
  assert.match(c.subject, /December 2026/)
  const s = buildVleSummaryEmail([{ barberId: 9, name: "Aiden", months: ["2026-12"], decision: "no-email", to: null, lastChaseAt: null, nextChaseOn: null }], "2027-01-08")
  assert.doesNotMatch(s.html + s.subject, /martin@/i)
  assert.equal(KIND_POLICY["vle-review-chase"]?.decision, "own-item")
  assert.equal(KIND_POLICY["vle-review-summary"]?.decision, "no-ceo")
})

test("cron: daily 08:00 UK (07:00 + 08:00 UTC) in register and vercel.json", () => {
  const e = CRON_REGISTER.find((x) => x.id === "vle-review-chase")
  assert.ok(e)
  assert.deepEqual(e!.schedules, ["0 7,8 * * *"])
  const cfg = JSON.parse(readFileSync("vercel.json", "utf8"))
  assert.ok(cfg.crons.some((c: { path: string; schedule: string }) => c.path === "/api/cron/team?step=vle-review-chase" && c.schedule === "0 7,8 * * *"))
})
