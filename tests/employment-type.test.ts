import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import type { RuleUser } from "../lib/access-rules"
import {
  FIRST_HR_INPUT_BARBER_ID,
  UNEVIDENCED_LABEL,
  canEditEmploymentType,
  employmentInputQueue,
  employmentStatus,
  employmentValueLabel,
  validateEmploymentTypeChange,
  type EmploymentRow,
} from "../lib/people/employment-type-shared"
import { employmentLabelFor, visibleDirectory, type DirectoryPerson } from "../lib/people-tab-shared"
import { buildPayOversight } from "../lib/pay-oversight-shared"
import { buildSnapshot, employmentOn, payWeekEnding, type PersonInput, type RunInputs } from "../lib/taxassist/run-shared"

const base = { isCompany: true, isOwner: false, isHrLead: false, canViewDashboard: true }
const martin: RuleUser = { ...base, id: "u-martin", email: "martin@lessthanzerobarbers.com", isOwner: true }
const cosmin: RuleUser = { ...base, id: "u-cosmin", email: "cosmin@lessthanzerobarbers.com", isOwner: true }
const luke: RuleUser = { ...base, id: "u-luke", email: "luke@lessthanzerobarbers.com", isHrLead: true }
const mario: RuleUser = { ...base, id: "u-mario", email: "mario@lessthanzerobarbers.com", managesTeam: true }
const rossco: RuleUser = { isCompany: false, isOwner: false, isHrLead: false, canViewDashboard: false, id: "u-rossco", managesTeam: true }
const barber: RuleUser = { isCompany: false, isOwner: false, isHrLead: false, canViewDashboard: false, id: "u-logan" }

const TODAY = "2026-12-21"

// Mirrors Logan Stead's live backfill: employed per payslips, then null (not evidenced) after the last one.
const loganRows: EmploymentRow[] = [
  { id: 1, value: "employed", effectiveFrom: "2025-05-03", dateEvidenced: false, evidence: "payslips", reason: "Stage 10 backfill", actorUserId: "system:stage-10-backfill", actorName: "Stage 10 backfill", recordedAt: "2026-12-17T13:56:30Z" },
  { id: 2, value: null, effectiveFrom: "2025-11-08", dateEvidenced: false, evidence: "no payslip after 2025-11-07; current type not evidenced", reason: "Stage 10 backfill", actorUserId: "system:stage-10-backfill", actorName: "Stage 10 backfill", recordedAt: "2026-12-17T13:56:30Z" },
]

const input = (over: Partial<Parameters<typeof validateEmploymentTypeChange>[1]> = {}) => ({
  barberId: FIRST_HR_INPUT_BARBER_ID,
  value: "self-employed",
  effectiveFrom: "2026-12-22",
  reason: "Confirmed chair-rent agreement with Luke",
  evidence: "Signed chair-rent agreement on file",
  ...over,
})

describe("(a) only HR leads can edit employment type", () => {
  test("Martin, Cosmin and Luke can edit", () => {
    for (const u of [martin, cosmin, luke]) {
      assert.equal(canEditEmploymentType(u), true, u.id)
      assert.equal(validateEmploymentTypeChange(loganRows, input(), { today: TODAY, actor: u }), null, u.id)
    }
  })
  test("managers, leadership without HR and barbers are refused", () => {
    for (const u of [mario, rossco, barber]) {
      assert.equal(canEditEmploymentType(u), false, u.id)
      assert.match(validateEmploymentTypeChange(loganRows, input(), { today: TODAY, actor: u }) ?? "", /Only HR leads/)
    }
  })
  test("server action re-checks HR on the server before any write", () => {
    const src = readFileSync("app/people/[id]/employment-actions.ts", "utf8")
    assert.match(src, /"use server"/)
    assert.match(src, /validateEmploymentTypeChange/)
    assert.match(src, /employmentWriteBlock/)
  })
  test("invalid values, missing reason or evidence are refused", () => {
    const ctx = { today: TODAY, actor: luke }
    assert.ok(validateEmploymentTypeChange(loganRows, input({ value: "contractor" }), ctx))
    assert.ok(validateEmploymentTypeChange(loganRows, input({ reason: "" }), ctx))
    assert.ok(validateEmploymentTypeChange(loganRows, input({ evidence: "" }), ctx))
  })
})

describe("(b) unevidenced type shows 'No employment type recorded'", () => {
  test("person record status", () => {
    const s = employmentStatus(loganRows, TODAY)
    assert.equal(s.kind, "unevidenced")
    assert.equal(s.label, "No employment type recorded")
    assert.equal(UNEVIDENCED_LABEL, "No employment type recorded")
    assert.equal(employmentStatus([], TODAY).label, UNEVIDENCED_LABEL)
    assert.equal(employmentValueLabel(null), UNEVIDENCED_LABEL)
  })
  test("never silently treated as employed", () => {
    assert.notEqual(employmentStatus(loganRows, TODAY).kind, "employed")
    assert.notEqual(employmentStatus([], TODAY).kind, "employed")
  })
  test("directory list label", () => {
    const p: DirectoryPerson = {
      id: 10, name: "Logan Stead", role: "Barber", siteId: 3, siteName: "Woodseats", managerUserId: "u-luke",
      managerName: "Luke", userId: "u-logan", active: true, suspended: false, isApprentice: false,
      employment: employmentStatus(loganRows, TODAY),
    }
    const [row] = visibleDirectory(luke, [p], null)
    assert.equal(employmentLabelFor(row), "No employment type recorded")
    assert.equal(employmentLabelFor({ employment: undefined }), "No employment type recorded")
    assert.equal(employmentLabelFor({ employment: employmentStatus([{ ...loganRows[0], id: 3, effectiveFrom: "2026-01-01", value: "employed" }], TODAY) }), "Employed")
  })
  test("record and directory render the label", () => {
    assert.match(readFileSync("components/people/employment-type-card.tsx", "utf8"), /status\.label|UNEVIDENCED_LABEL/)
    assert.match(readFileSync("components/people/people-directory-list.tsx", "utf8"), /employmentLabel/)
  })
})

describe("(c) effective-dated, append-only history with set-by / date audit", () => {
  test("a new row becomes current from its date; prior rows are kept", () => {
    const next: EmploymentRow = { id: 3, value: "self-employed", effectiveFrom: "2026-12-22", dateEvidenced: true, evidence: "Signed chair-rent agreement", reason: "Confirmed", actorUserId: "u-luke", actorName: "Luke Dilly", recordedAt: "2026-12-21T10:00:00Z" }
    const rows = [...loganRows, next]
    const before = employmentStatus(rows, "2026-12-21")
    assert.equal(before.kind, "unevidenced")
    assert.equal(before.scheduled.length, 1)
    const after = employmentStatus(rows, "2026-12-22")
    assert.equal(after.kind, "self-employed")
    assert.equal(after.current?.actorName, "Luke Dilly")
    assert.equal(after.current?.recordedAt, "2026-12-21T10:00:00Z")
    assert.equal(after.current?.effectiveFrom, "2026-12-22")
    assert.deepEqual(after.history.map((r) => r.id), [1, 2, 3])
  })
  test("cannot back-date over or on top of existing history", () => {
    const ctx = { today: TODAY, actor: luke }
    assert.match(validateEmploymentTypeChange(loganRows, input({ effectiveFrom: "2025-11-08" }), ctx) ?? "", /append-only/)
    assert.match(validateEmploymentTypeChange(loganRows, input({ effectiveFrom: "2025-01-01" }), ctx) ?? "", /append-only/)
  })
  test("the store only inserts (never deletes; the one update is the audited date correction) and writes an audit row", () => {
    const src = readFileSync("lib/people/employment-type.ts", "utf8")
    assert.match(src, /insert into person_attribute_history/i)
    assert.doesNotMatch(src, /delete from person_attribute_history/i)
    const updates = src.match(/update person_attribute_history/gi) ?? []
    assert.equal(updates.length, 1)
    assert.match(src, /with changed as \(\s*update person_attribute_history set effective_from[\s\S]*?insert into hr_audit_log[\s\S]*?from changed/)
    assert.match(src, /from "@\/lib\/hr-audit"/)
    assert.match(src, /await audit\(/)
  })
})

describe("(d) TaxAssist treats an unevidenced type as an exception, not employed", () => {
  const WEEK = payWeekEnding("2026-12-26")
  const logan: PersonInput = {
    barberId: 10, name: "Logan Stead", siteName: "Woodseats", active: true, isApprentice: false,
    apprenticeStartDate: null, dateOfBirth: null, leavingDate: null,
    employment: loganRows.map((r) => ({ value: r.value, effectiveFrom: r.effectiveFrom })),
    payBasis: [{ value: { kind: "hourly", rate: 7.55 }, effectiveFrom: "2025-05-03" }],
    payRates: [], rotaMins: Object.fromEntries(WEEK.dates.map((d) => [d, 480])),
    holidays: [], sickness: [], grossNewestFirst: [], workedNewestFirst: [],
  }
  const martinP: PersonInput = { ...logan, barberId: 14, name: "Martin", employment: [], payBasis: [] }
  const inputs: RunInputs = { week: WEEK, people: [logan, martinP], sspRules: [], minimumWage: [] } as unknown as RunInputs

  test("not employed on any day", () => {
    for (const d of WEEK.dates) assert.notEqual(employmentOn(logan, d), "employed")
  })
  test("excluded from the draft and raised as a material exception", () => {
    const s = buildSnapshot(inputs)
    assert.equal(s.lines.length, 0)
    for (const id of [10, 14]) {
      const e = s.exceptions.find((x) => x.barberId === id && x.code === "employment-unknown")
      assert.ok(e, `exception for ${id}`)
      assert.equal(e!.severity, "material")
      assert.match(e!.message, /no employment type recorded/i)
      assert.match(e!.message, /not treated as employed/)
    }
  })
})

describe("(e) Logan's type stays unevidenced and is first in the HR queue", () => {
  test("no code or script in this change writes an employment type for anyone", () => {
    const scripts = readdirSync("scripts").filter((f) => /employment/i.test(f))
    assert.deepEqual(scripts, [])
    assert.equal(FIRST_HR_INPUT_BARBER_ID, 10)
  })
  test("Logan remains 'No employment type recorded' until HR sets it", () => {
    assert.equal(employmentStatus(loganRows, TODAY).kind, "unevidenced")
  })
  test("input queue puts Logan first", () => {
    const q = employmentInputQueue([
      { id: 14, name: "Adam", active: true, employment: { kind: "unevidenced" as const } },
      { id: 10, name: "Logan Stead", active: true, employment: { kind: "unevidenced" as const } },
      { id: 17, name: "Jake", active: true, employment: { kind: "employed" as const } },
    ])
    assert.deepEqual(q.map((p) => p.id), [10, 14])
  })
  test("pay-oversight queue (HR: Luke/Cosmin) leads with Logan and links to the employment field", () => {
    const flagged = (barberId: number, name: string) => ({
      person: { barberId, name, scope: { kind: "flagged", reason: "Employment status not evidenced for this week — HR to confirm whether in scope" } },
      weeks: [],
      payslipCount: 0,
    })
    const items = buildPayOversight({
      people: [flagged(14, "Martin"), flagged(10, "Logan Stead")] as never,
      taxassistRuns: [],
      payTerms: [],
    })
    assert.equal(items[0].key, "scope:10")
    assert.equal(items[0].href, "/people/10#employment")
    assert.match(items[0].title, /no employment type recorded/i)
    assert.match(items[0].detail, /Luke Dilly/)
    assert.match(items[0].owner, /Cosmin \/ Luke/)
  })
})
