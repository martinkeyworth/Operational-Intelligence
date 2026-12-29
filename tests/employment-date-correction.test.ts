import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import type { RuleUser } from "../lib/access-rules"
import {
  DATE_CORRECTION_ACTION,
  buildDateCorrectionAudit,
  correctionFromAudit,
  employmentStatus,
  isCorrected,
  ukDateLabel,
  ukDateTimeLabel,
  validateEffectiveDateCorrection,
  type EffectiveDateCorrectionInput,
  type EmploymentRow,
} from "../lib/people/employment-type-shared"

const base = { isCompany: true, isOwner: false, isHrLead: false, canViewDashboard: true }
const martin: RuleUser = { ...base, id: "u-martin", email: "martin@lessthanzerobarbers.com", isOwner: true }
const cosmin: RuleUser = { ...base, id: "u-cosmin", email: "cosmin@lessthanzerobarbers.com", isOwner: true }
const luke: RuleUser = { ...base, id: "u-luke", email: "luke@lessthanzerobarbers.com", isHrLead: true }
const mario: RuleUser = { ...base, id: "u-mario", email: "mario@lessthanzerobarbers.com", managesTeam: true }
const barber: RuleUser = { isCompany: false, isOwner: false, isHrLead: false, canViewDashboard: false, id: "u-logan" }

const row = (over: Partial<EmploymentRow> & Pick<EmploymentRow, "id" | "effectiveFrom">): EmploymentRow => ({
  value: "self-employed",
  dateEvidenced: true,
  evidence: "Contract",
  reason: "Progression to barber",
  actorUserId: "u-luke",
  actorName: "Luke Dilly",
  recordedAt: "2026-12-21T17:55:16Z",
  ...over,
})

// Synthetic history (not live data): apprentice/employed, then self-employed from contract.
const history: EmploymentRow[] = [
  row({ id: 1, value: "employed", effectiveFrom: "2025-05-03", dateEvidenced: false, evidence: "payslips", reason: "Backfill" }),
  row({ id: 2, effectiveFrom: "2025-11-17" }),
]

const input = (over: Partial<EffectiveDateCorrectionInput> = {}): EffectiveDateCorrectionInput => ({
  barberId: 10,
  entryId: 2,
  newDate: "2025-11-04",
  reason: "HR (Luke) confirmed self-employment began 4 Nov 2025",
  ...over,
})

describe("correct effective date: HR only", () => {
  test("HR leads (Martin, Cosmin, Luke) may correct", () => {
    for (const actor of [martin, cosmin, luke]) assert.equal(validateEffectiveDateCorrection(history, input(), { actor }), null)
  })
  test("a manager or barber is refused", () => {
    for (const actor of [mario, barber]) assert.match(validateEffectiveDateCorrection(history, input(), { actor }) ?? "", /Only HR leads/)
  })
  test("server action checks HR before anything else", () => {
    const src = readFileSync("app/people/[id]/employment-actions.ts", "utf8")
    const fn = src.slice(src.indexOf("export async function correctEmploymentDate"))
    assert.ok(fn.indexOf("canEditEmploymentType(user)") < fn.indexOf("correctEmploymentEffectiveDate("))
    assert.match(fn, /validateEffectiveDateCorrection\(rows, input, \{ actor: user \}\)/)
  })
})

describe("correct effective date: reason and date rules", () => {
  test("reason is required", () => {
    for (const reason of ["", "   ", "ok"])
      assert.match(validateEffectiveDateCorrection(history, input({ reason }), { actor: luke }) ?? "", /reason/i)
  })
  test("invalid or unchanged dates are refused", () => {
    assert.match(validateEffectiveDateCorrection(history, input({ newDate: "2025-02-30" }), { actor: luke }) ?? "", /valid/)
    assert.match(validateEffectiveDateCorrection(history, input({ newDate: "4/11/2025" }), { actor: luke }) ?? "", /valid/)
    assert.match(validateEffectiveDateCorrection(history, input({ newDate: "2025-11-17" }), { actor: luke }) ?? "", /already effective from 17 Nov 2025/)
  })
  test("an earlier date than the last change is allowed (unlike Set employment type)", () => {
    assert.equal(validateEffectiveDateCorrection(history, input({ newDate: "2025-11-04" }), { actor: luke }), null)
  })
  test("the entry cannot jump past a neighbour", () => {
    assert.match(validateEffectiveDateCorrection(history, input({ newDate: "2025-04-01" }), { actor: luke }) ?? "", /after the previous entry/)
    assert.match(validateEffectiveDateCorrection(history, input({ entryId: 1, newDate: "2025-12-01" }), { actor: luke }) ?? "", /before the next entry/)
  })
  test("a date already used by another entry is refused and names it", () => {
    const withCorrectionEntry = [...history, row({ id: 3, effectiveFrom: "2025-11-04", reason: "Correction entry" })]
    const err = validateEffectiveDateCorrection(withCorrectionEntry, input({ newDate: "2025-11-04" }), { actor: luke })
    assert.match(err ?? "", /#3/)
    assert.match(err ?? "", /4 Nov 2025/)
  })
  test("an unknown entry is refused", () => {
    assert.match(validateEffectiveDateCorrection(history, input({ entryId: 99 }), { actor: luke }) ?? "", /not found/)
  })
})

describe("correct effective date: audit log", () => {
  const at = new Date("2026-12-30T09:15:00Z")
  const a = buildDateCorrectionAudit(history[1], input(), { id: "u-luke", name: "Luke Dilly" }, at)
  test("records old date, new date, reason, who and when", () => {
    assert.equal(a.action, DATE_CORRECTION_ACTION)
    assert.equal(a.detail.oldDate, "2025-11-17")
    assert.equal(a.detail.newDate, "2025-11-04")
    assert.equal(a.detail.reason, "HR (Luke) confirmed self-employment began 4 Nov 2025")
    assert.equal(a.detail.correctedBy, "Luke Dilly")
    assert.equal(a.detail.correctedById, "u-luke")
    assert.equal(a.detail.correctedAt, "2026-12-30T09:15:00.000Z")
    assert.equal(a.detail.entryId, 2)
    assert.equal(a.summary, "Effective date of Self-employed entry corrected from 17 Nov 2025 to 4 Nov 2025")
  })
  test("reads back from the audit log as a correction", () => {
    assert.deepEqual(correctionFromAudit(JSON.parse(JSON.stringify(a.detail)), "Luke Dilly", "x"), {
      oldDate: "2025-11-17",
      newDate: "2025-11-04",
      reason: "HR (Luke) confirmed self-employment began 4 Nov 2025",
      correctedBy: "Luke Dilly",
      correctedAt: "2026-12-30T09:15:00.000Z",
    })
    assert.equal(correctionFromAudit({ summary: "other" }, null, "x"), null)
  })
  test("the date change and its audit line are one SQL statement (no silent overwrite)", () => {
    const src = readFileSync("lib/people/employment-type.ts", "utf8")
    const fn = src.slice(src.indexOf("export async function correctEmploymentEffectiveDate"), src.indexOf("export async function appendEmploymentType"))
    assert.match(fn, /with changed as \(\s*update person_attribute_history set effective_from/)
    assert.match(fn, /insert into hr_audit_log[\s\S]*from changed/)
    assert.match(fn, /and effective_from = \$\{entry\.effectiveFrom\}/)
    assert.match(fn, /employmentWriteBlock\(\)/)
  })
  test("UK date and time labels", () => {
    assert.equal(ukDateLabel("2025-11-04"), "4 Nov 2025")
    assert.equal(ukDateTimeLabel("2026-07-01T08:05:00Z"), "1 Jul 2026, 09:05")
  })
})

describe("correct effective date: corrected flag", () => {
  test("an entry with a correction is flagged; others are not", () => {
    const corrected = row({
      id: 2,
      effectiveFrom: "2025-11-04",
      corrections: [{ oldDate: "2025-11-17", newDate: "2025-11-04", reason: "HR confirmed", correctedBy: "Luke Dilly", correctedAt: "2026-12-30T09:15:00Z" }],
    })
    assert.equal(isCorrected(corrected), true)
    assert.equal(isCorrected(history[0]), false)
    const status = employmentStatus([history[0], corrected], "2026-12-30")
    assert.equal(status.current?.effectiveFrom, "2025-11-04")
    assert.equal(isCorrected(status.current!), true)
  })
  test("the history list shows the Corrected marker and details, and the form only to HR", () => {
    const card = readFileSync("components/people/employment-type-card.tsx", "utf8")
    assert.match(card, /isCorrected\(r\) &&/)
    assert.match(card, />\s*Corrected\s*</)
    assert.match(card, /Effective date corrected from \{ukDateLabel\(c\.oldDate\)\} to \{ukDateLabel\(c\.newDate\)\} by \{c\.correctedBy\}/)
    assert.match(card, /\{canEdit && \(\s*<EmploymentDateCorrection/)
  })
  test("no RAG or Critical wording in the new code", () => {
    for (const f of ["components/people/employment-date-correction.tsx", "lib/people/employment-type-shared.ts"]) {
      const src = readFileSync(f, "utf8")
      assert.doesNotMatch(src, /\bRAG\b|Critical/)
    }
  })
})
