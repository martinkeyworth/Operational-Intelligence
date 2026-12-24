import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  PAYROLL_CHECKLIST_ADDITIONS,
  PAYROLL_DELETE_PEOPLE,
  PAYROLL_FLAGS,
  PAYROLL_HISTORY_INSERTS,
  PAYROLL_NEW_PEOPLE,
  PAYROLL_SOURCE,
  PAYROLL_SPELLS,
  PAYROLL_SUPERSEDE,
  dayAfter,
  payrollFor,
  payrollSummary,
} from "../lib/nmw/payroll-overrides-shared"
import { STATED_PERIODS, periodGaps } from "../lib/nmw/history-shared"

const ins = (who: number | string) => PAYROLL_HISTORY_INSERTS.filter((h) => h.who === who)
const at = (who: number | string, from: string) => ins(who).find((h) => h.from === from)
const sup = (id: number) => PAYROLL_SUPERSEDE.find((s) => s.id === id)
const stated = (k: string) => STATED_PERIODS.find((p) => p.key === k)!
const noEvidence = { dateOfBirth: null, apprenticeStartDate: null, payslips: 0, wageWeeks: 0 }

test("source label is exact and on every inserted row and new record", () => {
  assert.equal(
    PAYROLL_SOURCE,
    "Payroll — LTZ Barbers Ltd Employee Pay Details (printed 23 Dec 2026); Martin ruling 24 Dec 2026: payroll overrides",
  )
  for (const h of PAYROLL_HISTORY_INSERTS) assert.ok(h.evidence.startsWith(PAYROLL_SOURCE), `${h.who} ${h.from}`)
  for (const p of PAYROLL_NEW_PEOPLE) assert.ok(p.note.startsWith(PAYROLL_SOURCE))
})

test("all 20 people from the ruling are covered (19 spells + Adam Guest deleted)", () => {
  assert.equal(PAYROLL_SPELLS.length, 19)
  assert.equal(new Set(PAYROLL_SPELLS.map((s) => s.key)).size, 19)
  assert.ok(!PAYROLL_SPELLS.some((s) => s.personName === "Adam Guest"))
  assert.deepEqual(PAYROLL_DELETE_PEOPLE.map((p) => p.name), ["Adam Guest"])
})

test("uncertain dates are never presented as exact", () => {
  for (const h of PAYROLL_HISTORY_INSERTS) {
    if (/~/.test(h.evidence)) assert.match(h.evidence, /UNCERTAIN|uncertain/, `${h.who} ${h.from}`)
    if (h.value === null || /First payroll payment/.test(h.evidence)) assert.equal(h.evidenced, false, `${h.who} ${h.from} payment-derived`)
  }
  assert.match(at(3, "2022-10-01")!.evidence, /UNCERTAIN/)
  assert.match(at(27, "2022-12-10")!.evidence, /UNCERTAIN/)
  assert.equal(payrollFor("cosmin-sustar").lastPaid!.certain, false)
})

test("1 Daniel Somerset: employed from 10 Jul 2020, off payroll from 2 Apr 2022; Apr 2021 and 2021–2024 rows superseded", () => {
  assert.equal(at(28, "2020-07-10")!.value, "employed")
  assert.equal(at(28, "2022-04-02")!.value, null)
  assert.ok(sup(127) && sup(128))
})

test("2 Cosmin: employed from 10 Jul 2020, self-employed 26 Oct 2022 unchanged, last payment ~4 Nov 2022 uncertain", () => {
  assert.equal(at(1, "2020-07-10")!.value, "employed")
  const se = at(1, "2022-10-26")!
  assert.equal(se.value, "self-employed")
  assert.equal(se.evidenced, true)
  assert.match(se.evidence, /~4 Nov 2022/)
  assert.match(se.evidence, /UNCERTAIN/)
  assert.ok(sup(111) && sup(161))
  assert.equal(ins(1).some((h) => h.value === null), false, "no end row after self-employment")
})

test("3 David Adrian 20 Aug 2021 – 1 Apr 2022", () => {
  assert.equal(at(48, "2021-08-20")!.value, "employed")
  assert.equal(at(48, "2022-04-02")!.value, null)
})

test("4 Ravi: first paid 23 Apr 2021 at £161.25; last ~30 Sep 2022 at £180.38; no pay-basis row invented", () => {
  assert.match(at(3, "2021-04-23")!.evidence, /£161\.25\/week = £4\.30 × 37\.5h/)
  assert.match(at(3, "2022-10-01")!.evidence, /£180\.38\/week = £4\.81 × 37\.5h/)
  assert.ok(sup(114) && sup(115))
  assert.equal(PAYROLL_HISTORY_INSERTS.some((h) => (h.attr as string) === "payBasis"), false)
})

test("5 Rowan: start 26 Apr 2021 stands; 28 May 2021 was his fifth payslip, YTD is LTZ's own", () => {
  const r = at(44, "2021-04-26")!
  assert.equal(r.evidenced, true)
  assert.match(r.evidence, /First LTZ pay 30 Apr 2021/)
  assert.match(r.evidence, /FIFTH/)
  assert.doesNotMatch(r.evidence, /his first payslip|previous employer's pay forward/i)
  assert.match(stated("rowan-stancer-apprentice").note ?? "", /fifth LTZ payslip/)
})

test("6 James Collins 26 Nov 2021, £161.25/week; leaving date kept", () => {
  assert.match(at(47, "2021-11-26")!.evidence, /£161\.25\/week/)
  assert.equal(ins(47).some((h) => h.value === null), false)
})

test("7 James Ingram: start 30 Apr 2021, Ingman/Ingram spelling noted, name unchanged", () => {
  assert.match(at(49, "2021-04-30")!.evidence, /"Ingman" in 2021-22 and "Ingram" in 2022-23/)
  assert.equal(stated("james-ingram-listed").personName, "James Ingram")
})

test("8 Connor: £180.38 = £4.81 × 37.5h replaces £4.30; end ~9 Dec 2022 uncertain", () => {
  assert.match(at(27, "2022-12-10")!.evidence, /£4\.81 × 37\.5h, the correct apprentice rate/)
  assert.ok(sup(126))
})

test("9–11 Archie, Tom, Finlay first payment dates; Tom has no invented end row", () => {
  assert.ok(at(31, "2022-09-09"))
  assert.ok(at(29, "2023-07-28"))
  assert.equal(ins(29).some((h) => h.value === null), false)
  assert.ok(at(19, "2024-08-02"))
  assert.ok(sup(78))
})

test("12 Logan: contradicting 8 Nov gap removed, self-employed 17 Nov unchanged (no insert)", () => {
  assert.ok(sup(36))
  assert.equal(ins(10).length, 0)
})

test("13 Leland: off payroll from 4 Apr 2026, 21 × £120.80; payslip conflict flagged, payslips not rewritten", () => {
  assert.match(at(11, "2026-04-04")!.evidence, /21 payments of £120\.80/)
  assert.ok(payrollFor("leland-procter").hrFlags.some((f) => /£128\.00/.test(f)))
})

test("14–16 single payments: Taylor conflict flagged, Leighton consistent, Morgan one week", () => {
  assert.ok(payrollFor("taylor-wright-bennett").hrFlags.some((f) => /£158\.55/.test(f) && /£143\.45/.test(f)))
  assert.equal(ins(20).length + ins(21).length, 0)
  assert.ok(at(46, "2021-08-13") && at(46, "2021-08-14"))
  assert.match(payrollSummary(payrollFor("morgan-herring")), /£141\.90 single payment/)
})

test("17 Luke: £323.23 one-off labelled holiday pay, not unexplained, no HR flag, no history row", () => {
  const l = payrollFor("luke-dilly")
  assert.deepEqual(l.oneOffPayments, [{ amount: 323.23, window: "Jun–Dec 2022", label: "holiday pay", explainedBy: "Martin, 24 Dec 2026" }])
  assert.equal(l.hrFlags.length, 0)
  assert.ok(!PAYROLL_CHECKLIST_ADDITIONS.some((c) => /Luke|323\.23/.test(c)))
  assert.ok(l.unchanged.includes("Self-employed from 4 Jun 2022"))
  assert.equal(l.lastPaid?.date, "2022-06-10")
  assert.equal(l.weeklyGross, 180.38)
  assert.equal(ins(4).length, 0)
  const note = stated("luke-apprentice").note ?? ""
  assert.match(note, /£323\.23 .*holiday pay/)
  assert.doesNotMatch(note, /unexplained/i)
  for (const s of PAYROLL_SPELLS) for (const t of [...s.notRepresentable, ...s.hrFlags]) assert.doesNotMatch(t, /unexplained/i)
})

test("18 Adam Guest: deleted (Martin named him); nothing re-creates or references him", () => {
  assert.deepEqual(PAYROLL_DELETE_PEOPLE.map((p) => [p.barberId, p.name]), [[45, "Adam Guest"]])
  assert.match(PAYROLL_DELETE_PEOPLE[0].why, /no revenue or RTB data/)
  assert.ok(!PAYROLL_SPELLS.some((s) => s.barberId === 45 || /Adam Guest/.test(s.personName)))
  assert.equal(ins(45).length, 0)
  assert.ok(!PAYROLL_SUPERSEDE.some((s) => s.barberId === 45))
  assert.ok(!STATED_PERIODS.some((p) => /Adam Guest/i.test(p.personName)))
  assert.doesNotMatch(readFileSync("scripts/apply-six-year-window-records.mjs", "utf8"), /name: "Adam Guest"/)
})

test("standing rule is never applied automatically: only Martin-named people are deleted", () => {
  assert.equal(PAYROLL_DELETE_PEOPLE.length, 1)
  const script = readFileSync("scripts/apply-payroll-overrides-2026-12-24.mjs", "utf8")
  assert.match(script, /PAYROLL_DELETE_PEOPLE/)
  assert.doesNotMatch(script, /delete from barbers where (?!id = \$1)/)
})

test("19 Bradley Allott: new basic record, 13 Aug – 29 Oct 2021, flagged for HR, external no login", () => {
  assert.deepEqual(PAYROLL_NEW_PEOPLE.map((p) => p.name), ["Bradley Allott"])
  assert.match(PAYROLL_NEW_PEOPLE[0].note, /External person, no login/)
  assert.ok(at("Bradley Allott", "2021-08-13") && at("Bradley Allott", "2021-10-30"))
  assert.ok(stated("bradley-allott-payroll"))
  assert.ok(payrollFor("bradley-allott").hrFlags.length > 0)
  assert.ok(!PAYROLL_SPELLS.some((s) => s.personName === "B Allott"))
})

test("20 Martin: monthly payroll throughout; contradicting Nov 2025 gap removed", () => {
  assert.ok(sup(56) && sup(118))
  assert.match(at(14, "2017-01-01")!.evidence, /monthly payroll throughout/)
  assert.equal(stated("martin-listed").kind, "employed")
})

test("every HR flag reaches the #191 checklist; flags cover every non-representable item", () => {
  const flagged = PAYROLL_SPELLS.flatMap((s) => s.hrFlags)
  assert.equal(PAYROLL_CHECKLIST_ADDITIONS.length, flagged.length)
  for (const s of PAYROLL_SPELLS) if (s.notRepresentable.length) assert.ok(PAYROLL_FLAGS.includes(s), s.key)
})

test("plan is internally consistent: unique insert keys, each same-key replacement superseded first", () => {
  const keys = PAYROLL_HISTORY_INSERTS.map((h) => `${h.who}|${h.attr}|${h.from}`)
  assert.equal(new Set(keys).size, keys.length)
  for (const s of PAYROLL_SUPERSEDE) {
    const clash = PAYROLL_HISTORY_INSERTS.find((h) => h.who === s.barberId && h.from === s.from)
    if (clash) assert.ok(PAYROLL_SUPERSEDE.indexOf(s) >= 0)
  }
  assert.equal(dayAfter("2022-12-31"), "2023-01-01")
})

test("code mirror agrees with payroll: each stated period's months match its payroll spell", () => {
  for (const p of STATED_PERIODS) {
    const s = p.payroll
    if (!s) continue
    if (s.firstPaid && p.fromMonth && !p.periodFrom) assert.equal(p.fromMonth, s.firstPaid.date.slice(0, 7), p.key)
    if (s.lastPaid && p.toMonth && !p.periodTo) assert.equal(p.toMonth, s.lastPaid.date.slice(0, 7), p.key)
  }
  assert.ok(!periodGaps(stated("ravi-apprentice"), noEvidence).includes("start date"))
})

test("script follows the audited route and never emails", () => {
  const src = readFileSync("scripts/apply-payroll-overrides-2026-12-24.mjs", "utf8")
  for (const s of ["requireHrApproval", "requireMergedOnMain", "auditRecord", "rollback", "--apply"]) assert.ok(src.includes(s), s)
  assert.doesNotMatch(src, /sendEmail|resend|email_log|payslip_confirmations|apprentice_payslips/i)
})
