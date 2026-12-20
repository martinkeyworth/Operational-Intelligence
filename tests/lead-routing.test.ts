import { test } from "node:test"
import assert from "node:assert/strict"
import {
  AREA_LEAD,
  LEADS,
  PROGRAMME_LEAD,
  areasLedBy,
  isChaseable,
  leadEmailForSubmission,
  leadForAreaKey,
  stillChaseable,
} from "../lib/lead-routing-shared"
import { NO_EMAIL_TRIGGER, buildConfirmationAudit } from "../lib/confirmation-audit-shared"
import { accountableFor, FUNCTION_AREAS } from "../lib/function-areas"

const MARIO = LEADS.mario.email

test("named lead mapping", () => {
  assert.equal(leadForAreaKey("RTB")?.email, MARIO)
  assert.equal(leadForAreaKey("Marketing")?.email, MARIO)
  assert.equal(leadForAreaKey("Capacity")?.email, LEADS.cosmin.email)
  assert.equal(leadForAreaKey("Subletting")?.email, LEADS.cosmin.email)
  assert.equal(leadForAreaKey("Strategy")?.email, LEADS.cosmin.email) // Expansion
  assert.equal(leadForAreaKey("Training")?.email, LEADS.ravi.email)
  assert.equal(leadForAreaKey("HR")?.email, LEADS.luke.email) // People
})

test("Mario leads only RTB and Marketing", () => {
  assert.deepEqual(areasLedBy(MARIO).sort(), ["Marketing", "RTB"])
  for (const area of ["Capacity", "Subletting", "Strategy", "Training", "HR"]) {
    assert.notEqual(AREA_LEAD[area].email, MARIO, area)
  }
})

test("fallback lead is never Mario", () => {
  assert.notEqual(PROGRAMME_LEAD.email, MARIO)
  assert.equal(leadForAreaKey("Unknown"), null)
  assert.notEqual(leadEmailForSubmission({ category: "KPI", label: "Something else" }), MARIO)
  assert.notEqual(leadEmailForSubmission({ category: "Other", label: "x" }), MARIO)
})

test("submission chase targets follow the mapping", () => {
  const cases: [string, string, string][] = [
    ["Takings", "Takings", MARIO],
    ["Confirmation", "Weekly confirmation", LEADS.cosmin.email],
    ["Subletting", "Subletting", LEADS.cosmin.email],
    ["Training", "Training week", LEADS.ravi.email],
    ["KPI", "HR — absence", LEADS.luke.email],
    ["KPI", "People — reviews", LEADS.luke.email],
    ["KPI", "Training — hours", LEADS.ravi.email],
    ["KPI", "Marketing — posts", MARIO],
  ]
  for (const [category, label, expected] of cases) {
    assert.equal(leadEmailForSubmission({ category, label }), expected, `${category}/${label}`)
  }
})

test("function-area UI labels use the same mapping", () => {
  for (const def of FUNCTION_AREAS) {
    const lead = leadForAreaKey(def.key)
    if (!lead) continue
    assert.equal(accountableFor(def.key)?.email?.toLowerCase?.() ?? lead.email, lead.email, def.key)
  }
  assert.notEqual(accountableFor("Capacity")?.email, MARIO)
  assert.notEqual(accountableFor("Strategy")?.email, MARIO)
})

test("confirmation audit records confirmer, time, trigger and actual recipients", () => {
  const at = new Date("2026-12-19T10:00:00Z")
  const rec = buildConfirmationAudit({
    kind: "site-week",
    entityId: "2:2026-12-19",
    weekEnding: "2026-12-19",
    confirmer: { id: "u1", name: "Rossco", email: "Rossco@Example.com" },
    confirmedAt: at,
    trigger: "weekly-cadence-advance",
    emails: [
      { kind: "cadence_narrative", recipient: "Cosmin@lessthanzerobarbers.com", status: "sent" },
      { kind: "cadence_narrative", recipient: "x@y.com", status: "failed" },
    ],
  })
  assert.equal(rec.detail.confirmerName, "Rossco")
  assert.equal(rec.detail.confirmerEmail, "rossco@example.com")
  assert.equal(rec.detail.confirmedAt, at.toISOString())
  assert.equal(rec.detail.emailTrigger, "weekly-cadence-advance")
  assert.deepEqual(rec.detail.emailRecipients, ["cosmin@lessthanzerobarbers.com"])
  assert.deepEqual(rec.detail.emailFailures, ["x@y.com"])
  assert.match(rec.summary, /Rossco confirmed site-week/)
})

test("confirmation audit states explicitly when no email was triggered", () => {
  const rec = buildConfirmationAudit({
    kind: "marketing-week",
    entityId: "2026-12-19",
    weekEnding: "2026-12-19",
    confirmer: { id: "u2", name: "Mario", email: MARIO },
    confirmedAt: new Date(),
    trigger: null,
    emails: [],
  })
  assert.equal(rec.detail.emailTrigger, NO_EMAIL_TRIGGER)
  assert.deepEqual(rec.detail.emailRecipients, [])
  assert.match(rec.summary, /no email triggered/)
})

test("confirmed items are never chased; unconfirmed still are", () => {
  assert.equal(isChaseable({ submitted: false }), true)
  assert.equal(isChaseable({ submitted: false, confirmed: false }), true)
  assert.equal(isChaseable({ submitted: true }), false)
  assert.equal(isChaseable({ submitted: false, confirmed: true }), false)
})

test("a queued chase drops items confirmed after it was built, idempotently", () => {
  const queued = [{ key: "confirmation-1" }, { key: "confirmation-2" }, { key: "takings-3" }]
  const live = new Set(["confirmation-2", "takings-3"]) // site 1 confirmed meanwhile
  const once = stillChaseable(queued, live)
  assert.deepEqual(once.map((i) => i.key), ["confirmation-2", "takings-3"])
  assert.deepEqual(stillChaseable(once, live), once)
  assert.deepEqual(stillChaseable(queued, new Set()), [])
})
