import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  APPRENTICE_EMPLOYED_LABEL,
  UNEVIDENCED_LABEL,
  employmentDisplayLabel,
  employmentStatus,
  type EmploymentRow,
} from "../lib/people/employment-type-shared"
import { employmentLabelFor } from "../lib/people-tab-shared"
import { employmentValueFor } from "../lib/people/registration-shared"

const TODAY = "2026-12-29"
const row = (value: EmploymentRow["value"], effectiveFrom: string): EmploymentRow => ({
  id: 1, value, effectiveFrom, dateEvidenced: true, evidence: "test", reason: "test",
  actorUserId: "u", actorName: "HR", recordedAt: `${effectiveFrom}T00:00:00Z`,
})

describe("employment-type display derivation (B3)", () => {
  test("Jake: Employed + apprentice flag from 20 Oct 2026 reads 'Apprentice · employed'", () => {
    const s = employmentStatus([row("employed", "2026-10-20")], TODAY)
    assert.equal(employmentDisplayLabel(s, true), "Apprentice · employed")
    assert.equal(employmentLabelFor({ employment: s, isApprentice: true }), APPRENTICE_EMPLOYED_LABEL)
  })
  test("Employed without the flag reads 'Employed'", () => {
    assert.equal(employmentDisplayLabel(employmentStatus([row("employed", "2026-01-01")], TODAY), false), "Employed")
  })
  test("Self-employed uses one casing", () => {
    assert.equal(employmentDisplayLabel(employmentStatus([row("self-employed", "2026-01-01")], TODAY), false), "Self-employed")
  })
  test("Aiden: no type recorded is never invented from the pay basis", () => {
    assert.equal(employmentDisplayLabel(employmentStatus([], TODAY), true), UNEVIDENCED_LABEL)
    assert.equal(employmentDisplayLabel(employmentStatus([], TODAY, { profitSplitInForce: true }), false), "No employment type recorded")
    assert.equal(employmentDisplayLabel(null, false), "No employment type recorded")
  })
  test("Register 'Apprentice' saves as Employed + apprentice flag", () => {
    assert.equal(employmentValueFor("apprentice"), "employed")
    assert.equal(employmentValueFor("employed"), "employed")
  })
})

describe("no RAG wording in the prompt view (B5)", () => {
  test("sickness thresholds carry no colour-rating words", () => {
    const src = readFileSync("components/team-self-service.tsx", "utf8")
    assert.doesNotMatch(src, /= amber|= red/)
  })
})
