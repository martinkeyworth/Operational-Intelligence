import { test } from "node:test"
import assert from "node:assert/strict"
import {
  KIND_POLICY,
  applyCeoChasePolicy,
  ceoChaseBlocked,
  hrChaseRecipients,
} from "../lib/ceo-chase-policy-shared"

const MARTIN = "martin@lessthanzerobarbers.com"
const COSMIN = "cosmin@lessthanzerobarbers.com"
const LUKE = "luke@lessthanzerobarbers.com"
const MARIO = "mario@lessthanzerobarbers.com"
const OWNERS = [MARTIN, COSMIN]
const LEADERSHIP = [MARTIN, COSMIN, LUKE] // team-notify leadershipRecipients()

const sorted = (a: string[]) => [...a].sort()

test("declaration review goes to Luke + Cosmin only", () => {
  const hr = hrChaseRecipients(OWNERS, [LUKE, MARTIN, COSMIN])
  assert.deepEqual(sorted(applyCeoChasePolicy("hr_declaration_flag", hr)), sorted([COSMIN, LUKE]))
  assert.equal(ceoChaseBlocked("hr_declaration_flag", MARTIN), true)
  assert.equal(ceoChaseBlocked("hr_declaration_flag", "Martin@LessThanZeroBarbers.com "), true)
})

test("every HR chase kind resolves to Cosmin + Luke", () => {
  const hr = hrChaseRecipients(OWNERS, [LUKE, MARTIN, COSMIN])
  for (const kind of ["hr_cash_disputed", "hr_details_changed", "hr_hours_tasks", "hr_daily_digest"]) {
    assert.deepEqual(sorted(applyCeoChasePolicy(kind, hr)), sorted([COSMIN, LUKE]), kind)
  }
})

test("no Martin in any no-ceo chase kind, whatever the input list", () => {
  const chaseKinds = Object.entries(KIND_POLICY).filter(([, p]) => p.decision === "no-ceo").map(([k]) => k)
  assert.ok(chaseKinds.length >= 15)
  for (const kind of chaseKinds) {
    const out = applyCeoChasePolicy(kind, [...LEADERSHIP, MARIO])
    assert.ok(!out.includes(MARTIN), kind)
    assert.ok(out.includes(COSMIN) && out.includes(LUKE) && out.includes(MARIO), kind)
  }
})

test("owner escalations keep Cosmin only", () => {
  for (const kind of ["cadence_escalation", "cadence_stalled_digest", "confirm_escalation", "submission_alert", "auto_escalation", "daily_exceptions"]) {
    assert.deepEqual(applyCeoChasePolicy(kind, OWNERS), [COSMIN], kind)
  }
  assert.deepEqual(sorted(applyCeoChasePolicy("team-1-2-1-overdue-escalation", LEADERSHIP)), sorted([COSMIN, LUKE]))
  assert.deepEqual(applyCeoChasePolicy("raid_ai_analysis", [COSMIN, MARTIN]), [COSMIN]) // cc list
})

test("CEO-owned and own-item kinds keep Martin", () => {
  for (const kind of ["narrative_request", "board_report", "red_action_reminder", "team-1-2-1-reminder", "team-1-2-1-overdue", "team-1-2-1-complete-link", "payslip-confirm-reminder", "confirm_prompt"]) {
    assert.equal(ceoChaseBlocked(kind, MARTIN), false, kind)
  }
})

test("informational kinds are unchanged", () => {
  for (const kind of ["brand_rtb_summary", "team-holiday", "team-sickness", "team-holiday-lookahead", "team-holiday-schedule", "team-360-admin"]) {
    assert.deepEqual(applyCeoChasePolicy(kind, LEADERSHIP), LEADERSHIP, kind)
  }
})

test("unknown kinds are unchanged (narrow scope)", () => {
  assert.deepEqual(applyCeoChasePolicy("password_reset", [MARTIN]), [MARTIN])
  assert.deepEqual(applyCeoChasePolicy("some-new-kind", OWNERS), OWNERS)
})

test("cadence_auto_advance: Martin only when it was his own CEO stage", () => {
  assert.equal(ceoChaseBlocked("cadence_auto_advance", MARTIN), true)
  assert.equal(ceoChaseBlocked("cadence_auto_advance", MARTIN, { ceoOwned: true }), false)
  assert.equal(ceoChaseBlocked("cadence_auto_advance", COSMIN), false)
})

test("suspended / missing HR leads and CEO never appear in HR chase list", () => {
  assert.deepEqual(sorted(hrChaseRecipients(OWNERS, [])), [COSMIN])
  assert.deepEqual(sorted(hrChaseRecipients([MARTIN], [MARTIN])), [])
})
