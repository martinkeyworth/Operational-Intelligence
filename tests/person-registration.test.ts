import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  APPRENTICE_START_DATE_LABEL,
  EMPTY_EXTRAS,
  REGISTRATION_STATE_LABEL,
  STEP2_REQUIRED_COUNT,
  canCompleteRegistration,
  canEditRegistrationDetails,
  canStartRegistration,
  employmentValueFor,
  mergeRegistrationGaps,
  registrationGaps,
  selfPromptGaps,
  startDateLabel,
  ukDate,
  validateExtras,
  validateStep1,
  writableExtraChanges,
  type RegistrationExtras,
} from "../lib/people/registration-shared"

const ctx = { siteIds: [1, 2, 3, 4], managerIds: ["mgr-1", "mgr-2"] }
const step1 = { fullName: "Sam  Example", employmentType: "apprentice", siteId: "1", managerUserId: "mgr-1", startDate: "2027-01-04" }

const fullDetails = {
  emergencyContactName: "Pat Example",
  emergencyContactRelationship: "Parent",
  emergencyContactPhone: "07700 900000",
  homeAddress: "1 High Street, Sheffield",
  niNumber: "QQ123456C",
  dateOfBirth: "2008-05-01",
}
const fullExtras: RegistrationExtras = {
  qualificationsHeld: "GCSE English\nGCSE Maths",
  rightToWorkSeen: true,
  rightToWorkSeenOn: "2026-12-20",
  trainingRequirement: "Level 2 required",
}

// ---------------------------------------------------------------- Step 1

test("step 1: all five fields valid → proceeds with normalised values", () => {
  const r = validateStep1(step1, ctx)
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.values.fullName, "Sam Example")
    assert.equal(r.values.siteId, 1)
    assert.equal(r.values.employmentType, "apprentice")
  }
})

test("step 1: every field is required to proceed", () => {
  for (const k of ["fullName", "employmentType", "siteId", "managerUserId", "startDate"] as const) {
    const r = validateStep1({ ...step1, [k]: "" }, ctx)
    assert.equal(r.ok, false, k)
    if (!r.ok) assert.ok(r.errors[k], `${k} flagged`)
  }
})

test("step 1: site and manager must be real options; type one of the four", () => {
  const r = validateStep1({ ...step1, siteId: "99", managerUserId: "nobody", employmentType: "contractor" }, ctx)
  assert.equal(r.ok, false)
  if (!r.ok) assert.deepEqual(Object.keys(r.errors).sort(), ["employmentType", "managerUserId", "siteId"])
})

test("step 1: apprentice start date labelled as sign-up date aligned with ATS/VLE", () => {
  assert.equal(startDateLabel("apprentice"), APPRENTICE_START_DATE_LABEL)
  assert.equal(startDateLabel("employed"), "Start date")
  const r = validateStep1({ ...step1, startDate: "" }, ctx)
  if (!r.ok) assert.match(r.errors.startDate!, /sign-up start date/)
  const page = readFileSync("components/people/registration-step1-form.tsx", "utf8")
  assert.match(page, /APPRENTICE_START_DATE_HINT/)
})

test("step 1: rejects impossible dates", () => {
  assert.equal(validateStep1({ ...step1, startDate: "2027-02-30" }, ctx).ok, false)
})

test("employment type maps onto the existing four-type dated status", () => {
  assert.equal(employmentValueFor("apprentice"), "employed")
  assert.equal(employmentValueFor("employed"), "employed")
  assert.equal(employmentValueFor("self-employed"), "self-employed")
  assert.equal(employmentValueFor("sublet"), "sublet")
})

// ---------------------------------------------------------------- Step 2 + incomplete state

test("step 2: nine required fields (six existing + three new)", () => {
  assert.equal(STEP2_REQUIRED_COUNT, 9)
  assert.equal(registrationGaps(null, EMPTY_EXTRAS).length, 9)
  assert.equal(registrationGaps(fullDetails, fullExtras).length, 0)
})

test("incomplete state: partial save flags exactly the missing fields", () => {
  const gaps = registrationGaps({ ...fullDetails, niNumber: null }, { ...fullExtras, trainingRequirement: null })
  assert.deepEqual(
    gaps.map((g) => g.label),
    ["National Insurance number", "Training requirement"],
  )
  assert.equal(REGISTRATION_STATE_LABEL.incomplete, "Registration incomplete")
})

test("right to work recorded as not seen is still a gap, with its own wording", () => {
  const gaps = registrationGaps(fullDetails, { ...fullExtras, rightToWorkSeen: false, rightToWorkSeenOn: null })
  assert.deepEqual(gaps.map((g) => g.label), ["Right to work evidence not yet seen"])
  const noDate = registrationGaps(fullDetails, { ...fullExtras, rightToWorkSeenOn: null })
  assert.deepEqual(noDate.map((g) => g.key), ["rightToWork"])
})

// ---------------------------------------------------------------- cannot complete while missing

test("cannot complete while any step 2 field is missing", () => {
  for (const k of Object.keys(fullDetails) as (keyof typeof fullDetails)[]) {
    const r = canCompleteRegistration({ ...fullDetails, [k]: null }, fullExtras)
    assert.equal(r.ok, false, k)
  }
  for (const k of Object.keys(fullExtras) as (keyof RegistrationExtras)[]) {
    const r = canCompleteRegistration(fullDetails, { ...fullExtras, [k]: null })
    assert.equal(r.ok, false, k)
  }
  const blank = canCompleteRegistration(fullDetails, { ...fullExtras, qualificationsHeld: "   " })
  assert.equal(blank.ok, false)
  if (!blank.ok) assert.match(blank.error, /can't be completed yet.*Qualifications held/)
})

test("can complete once every field is present", () => {
  assert.deepEqual(canCompleteRegistration(fullDetails, fullExtras), { ok: true })
})

test("server complete action re-checks the rule before writing", () => {
  const src = readFileSync("lib/people/registration.ts", "utf8")
  const fn = src.slice(src.indexOf("export async function completeRegistration"))
  assert.ok(fn.indexOf("canCompleteRegistration(") > -1)
  assert.ok(fn.indexOf("canCompleteRegistration(") < fn.indexOf("status = 'complete'"))
})

// ---------------------------------------------------------------- validation + who can write

test("extras validation: yes/no, no future or orphan date, not-seen clears date", () => {
  const today = "2026-12-29"
  assert.equal(validateExtras({ rightToWorkSeen: "maybe" }, today).ok, false)
  assert.equal(validateExtras({ rightToWorkSeen: "yes", rightToWorkSeenOn: "2027-01-05" }, today).ok, false)
  assert.equal(validateExtras({ rightToWorkSeenOn: "2026-12-01" }, today).ok, false)
  const notSeen = validateExtras({ rightToWorkSeen: "no" }, today)
  assert.deepEqual(notSeen, { ok: true, values: { rightToWorkSeen: false, rightToWorkSeenOn: null } })
  const q = validateExtras({ qualificationsHeld: " GCSE  English \n\n Level 1 " }, today)
  assert.deepEqual(q, { ok: true, values: { qualificationsHeld: "GCSE English\nLevel 1" } })
})

test("person may only fill their own blank qualifications; HR may set anything", () => {
  const values = { qualificationsHeld: "Level 2", rightToWorkSeen: true, trainingRequirement: "none" }
  assert.deepEqual(writableExtraChanges(EMPTY_EXTRAS, values, "self-supplied").map((c) => c.field), ["qualificationsHeld"])
  assert.equal(writableExtraChanges({ ...EMPTY_EXTRAS, qualificationsHeld: "x" }, values, "self-supplied").length, 0)
  assert.equal(writableExtraChanges(EMPTY_EXTRAS, values, "hr-entered").length, 3)
})

test("access: leaders/HR start; only HR edits personal details", () => {
  assert.equal(canStartRegistration({ isCompany: true, canViewDashboard: true }), true)
  assert.equal(canStartRegistration({ isHrLead: true }), true)
  assert.equal(canStartRegistration({ isCompany: false, canViewDashboard: true }), false)
  assert.equal(canEditRegistrationDetails({ isCompany: true, canViewDashboard: true } as never), false)
  assert.equal(canEditRegistrationDetails({ isHrLead: true }), true)
})

// ---------------------------------------------------------------- HR gaps view + self prompt

test("HR gaps view: only registering records gain the flag and new-field gaps", () => {
  const rows = [
    { barberId: 1, missingLabels: ["home address"] },
    { barberId: 2, missingLabels: [] },
  ]
  const out = mergeRegistrationGaps(rows, new Map([[2, { ...EMPTY_EXTRAS, qualificationsHeld: "L1" }]]))
  assert.deepEqual(out[0], { barberId: 1, missingLabels: ["home address"], registrationIncomplete: false })
  assert.equal(out[1].registrationIncomplete, true)
  assert.deepEqual(out[1].missingLabels, ["right to work check", "training requirement"])
})

test("self prompt lists own missing details; HR-held items not asked of the person", () => {
  const reg = { status: "incomplete" as const, extras: EMPTY_EXTRAS }
  const labels = selfPromptGaps({ ...fullDetails, homeAddress: null }, reg).map((g) => g.label)
  assert.deepEqual(labels, ["Home address", "Qualifications held"])
  assert.deepEqual(selfPromptGaps(fullDetails, null), [])
  assert.deepEqual(selfPromptGaps(fullDetails, { status: "complete", extras: EMPTY_EXTRAS }), [])
})

// ---------------------------------------------------------------- app rules

test("UK dates", () => {
  assert.equal(ukDate("2027-01-04"), "4 Jan 2027")
})

test("no RAG or Critical wording in the new registration files", () => {
  const files = [
    "lib/people/registration-shared.ts",
    "lib/people/registration.ts",
    "app/people/register/actions.ts",
    "app/people/register/page.tsx",
    "app/people/register/[id]/page.tsx",
    "components/people/registration-step1-form.tsx",
    "components/people/registration-step2-form.tsx",
    "components/people/registration-steps.tsx",
    "components/people/registration-summary.tsx",
  ]
  for (const f of files) {
    const src = readFileSync(f, "utf8")
    assert.doesNotMatch(src, /\bRAG\b|\bcritical\b|\b(red|amber|green) status\b/i, f)
  }
})

test("migration is additive only", () => {
  const sql = readFileSync("scripts/person-registration.sql", "utf8")
  assert.doesNotMatch(sql, /\bdrop\s+(table|column)\b|\bdelete\s+from\b|\btruncate\b/i)
})

// ── Follow-up: gaps view counts all nine fields for every record; complete control always shown ──
import { buildCompletionRows, completionSummary, completeControl, REQUIRED_FIELD_COUNT } from "../lib/people/registration-shared"

test("gaps view: existing record with six personal details but empty new fields is NOT complete", () => {
  const rows = buildCompletionRows(
    [{ barberId: 4, name: "Existing Person", active: true, hasLogin: true, missing: [] }],
    new Map([[4, { status: null, extras: EMPTY_EXTRAS }]]),
  )
  assert.equal(REQUIRED_FIELD_COUNT, 9)
  assert.equal(rows[0].complete, false)
  assert.equal(rows[0].registrationIncomplete, true)
  assert.equal(rows[0].missingLabels.length, 3)
  assert.ok(rows[0].missingLabels.some((l) => l.includes("qualifications")))
  assert.ok(rows[0].missingLabels.some((l) => l.includes("right to work")))
  assert.ok(rows[0].missingLabels.some((l) => l.includes("training")))
})

test("gaps view: record not in registration map (no new fields) still counts the three new fields", () => {
  const rows = buildCompletionRows([{ barberId: 7, name: "Old", active: false, hasLogin: false, missing: [] }], new Map())
  assert.equal(rows[0].complete, false)
  assert.equal(rows[0].stateLabel, "HR to complete (no login)")
})

test("gaps view: complete only with all nine fields; summary counts all nine", () => {
  const rows = buildCompletionRows(
    [
      { barberId: 1, name: "Full", active: true, hasLogin: true, missing: [] },
      { barberId: 2, name: "Gaps", active: true, hasLogin: true, missing: ["niNumber"] },
      { barberId: 3, name: "New fields only", active: true, hasLogin: false, missing: [] },
    ],
    new Map([
      [1, { status: null, extras: fullExtras }],
      [2, { status: null, extras: fullExtras }],
      [3, { status: null, extras: { ...fullExtras, trainingRequirement: null } }],
    ]),
  )
  assert.deepEqual(rows.map((r) => r.complete), [true, false, false])
  assert.equal(rows[1].awaitingPerson, true)
  assert.equal(rows[2].awaitingPerson, false)
  const s = completionSummary(rows)
  assert.match(s, /^1 of 3 people have complete details \(all 9 required fields\)/)
  assert.doesNotMatch(s, /\b(critical|red|amber|green|rag)\b/i)
})

test("complete control: always visible; disabled naming missing fields while gaps exist", () => {
  const gaps = registrationGaps({ ...fullDetails, niNumber: null }, { ...fullExtras, qualificationsHeld: null })
  const c = completeControl("incomplete", gaps)
  assert.equal(c.visible, true)
  assert.equal(c.disabled, true)
  assert.equal(c.label, "Mark registration complete")
  for (const g of gaps) assert.ok(c.reason!.includes(g.label))
  const legacy = completeControl(null, gaps)
  assert.equal(legacy.visible, true)
  assert.equal(legacy.disabled, true)
})

test("complete control: enabled with no gaps; shows complete once complete", () => {
  assert.equal(completeControl("incomplete", []).disabled, false)
  assert.equal(completeControl(null, []).disabled, false)
  const done = completeControl("complete", [])
  assert.equal(done.disabled, true)
  assert.equal(done.label, "Registration complete")
})

test("step 2 form renders the complete control unconditionally with its reason; page passes gaps", () => {
  const form = readFileSync("components/people/registration-step2-form.tsx", "utf8")
  assert.match(form, /completeControl\(status, gaps\)/)
  assert.doesNotMatch(form, /status === "incomplete" && \(\s*<Button/)
  assert.match(form, /\{control\.label\}/)
  assert.match(form, /\{control\.reason\}/)
  const page = readFileSync("app/people/register/[id]/page.tsx", "utf8")
  assert.match(page, /gaps=\{gaps\.map/)
  const server = readFileSync("lib/people/registration.ts", "utf8")
  assert.ok(server.indexOf("canCompleteRegistration") < server.indexOf("registration_status = 'complete'"))
})

test("record card shows Registration incomplete for any record with gaps, gaps panel uses all-records loader", () => {
  const card = readFileSync("components/people/registration-summary.tsx", "utf8")
  assert.match(card, /status === "complete" \? \[\] : registrationGaps/)
  const panel = readFileSync("components/people/personal-details-completion.tsx", "utf8")
  assert.match(panel, /loadAllRegistrationFields/)
  assert.match(panel, /buildCompletionRows/)
})
