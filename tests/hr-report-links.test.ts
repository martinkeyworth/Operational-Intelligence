import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { HR_REPORT_INDEX, hrReportLinkFor, summariseHrDirectory } from "../lib/hr-report-shared"

const APP = join(process.cwd(), "app")

/** True when a concrete pathname (no query/hash) matches a page route under app/. */
function routeExists(pathname: string): boolean {
  const segs = pathname.split("/").filter(Boolean)
  const walk = (dir: string, i: number): boolean => {
    if (i === segs.length) return existsSync(join(dir, "page.tsx"))
    if (existsSync(join(dir, segs[i])) && statSync(join(dir, segs[i])).isDirectory() && walk(join(dir, segs[i]), i + 1))
      return true
    for (const d of readdirSync(dir)) {
      const full = join(dir, d)
      if (!statSync(full).isDirectory()) continue
      if (d.startsWith("(") && walk(full, i)) return true
      if (/^\[[^.]+\]$/.test(d) && walk(full, i + 1)) return true
    }
    return false
  }
  return walk(APP, 0)
}

/** Pull every internal href / redirect target out of a source file; template ${} parts become a sample id. */
function linksIn(file: string): string[] {
  const src = readFileSync(join(process.cwd(), file), "utf8")
  const out = new Set<string>()
  const re = /(?:href=\{?|href:\s*|backHref=\{?|redirect\()\s*[`"](\/[^`"]*)[`"]/g
  for (const m of src.matchAll(re)) out.add(m[1].replace(/\$\{[^}]+\}/g, "1").split(/[?#]/)[0] || "/")
  return [...out]
}

const PEOPLE_SECTION_FILES = [
  "app/people/page.tsx",
  "app/people/[id]/page.tsx",
  "app/people/rota/page.tsx",
  "app/hr-report/page.tsx",
  "components/people/people-directory-list.tsx",
  "components/people/rota-grid.tsx",
  "components/people/employment-type-card.tsx",
  "components/people/one-to-one-inputs.tsx",
  "components/people/one-to-one-measures.tsx",
  "components/pay/people-pay-indicators.tsx",
  "components/pay/pay-timeline.tsx",
  "components/payslips-card.tsx",
]

test("HR Report index route exists (no 404)", () => {
  assert.equal(HR_REPORT_INDEX, "/hr-report")
  assert.ok(existsSync(join(APP, "hr-report", "page.tsx")))
  assert.ok(routeExists("/hr-report"))
})

test("People directory shows an HR Report link pointing at a real route", () => {
  const src = readFileSync(join(APP, "people", "page.tsx"), "utf8")
  assert.match(src, /href=\{HR_REPORT_INDEX\}/)
  assert.match(src, /HR Report/)
})

test("per-person HR report link only targets /hr-report/[id] when that page will resolve", () => {
  const reportable = new Set([17])
  assert.equal(hrReportLinkFor(17, reportable).href, "/hr-report/17")
  assert.equal(hrReportLinkFor(10, reportable).href, "/hr-report")
  const src = readFileSync(join(APP, "people", "[id]", "page.tsx"), "utf8")
  assert.doesNotMatch(src, /href:\s*`\/hr-report\/\$\{/)
  assert.match(src, /hrReportLinkFor\(/)
})

test("directory HR report summarises headcount, gaps and open issues from existing data", () => {
  const base = { role: "Barber", siteName: "Soresby", suspended: false, isApprentice: false, employmentEvidenced: true }
  const s = summariseHrDirectory(
    [
      { ...base, id: 17, name: "Jake", isApprentice: true, active: true, userId: "u17", managerUserId: "m" },
      { ...base, id: 10, name: "Logan", active: true, userId: "u10", managerUserId: null, employmentEvidenced: false },
      { ...base, id: 11, name: "Leland", active: false, suspended: true, userId: "u11", managerUserId: "m" },
      { ...base, id: 5, name: "Old", active: false, userId: null, managerUserId: null },
    ],
    [{ barberId: 17, dateOfBirth: null, apprenticeStartDate: "2026-09-01" }],
    [
      { barberId: 17, severity: "medium", status: "open" },
      { barberId: 17, severity: "high", status: "open" },
      { barberId: 10, severity: "low", status: "resolved" },
    ],
  )
  assert.deepEqual(s.headcount, { active: 2, inactive: 1, suspended: 1, apprentices: 1 })
  assert.equal(s.openIssues, 2)
  assert.deepEqual(s.issuesBySeverity, { high: 1, medium: 1, low: 0 })
  const jake = s.rows.find((r) => r.id === 17)!
  assert.deepEqual(jake.gaps, ["No date of birth"])
  assert.equal(jake.topSeverity, "high")
  assert.equal(jake.reportHref, "/hr-report/17")
  const logan = s.rows.find((r) => r.id === 10)!
  assert.deepEqual(logan.gaps, ["No manager", "Employment type not evidenced"])
  assert.equal(logan.openIssues, 0)
  assert.equal(logan.reportHref, null)
  assert.deepEqual(s.rows.find((r) => r.id === 5)!.gaps, [])
  assert.equal(s.peopleWithGaps, 2)
  for (const r of s.rows) if (r.reportHref) assert.ok(routeExists(r.reportHref))
})

test("HR report index keeps PayAdmin-only access like the per-person page", () => {
  const index = readFileSync(join(APP, "hr-report", "page.tsx"), "utf8")
  const person = readFileSync(join(APP, "hr-report", "[barberId]", "page.tsx"), "utf8")
  assert.match(index, /await requirePayAdmin\(\)/)
  assert.match(person, /await requirePayAdmin\(\)/)
})

test("every internal link in the People section resolves to an existing route", () => {
  const dead: string[] = []
  for (const f of PEOPLE_SECTION_FILES) {
    if (!existsSync(join(process.cwd(), f))) continue
    for (const l of linksIn(f)) if (!l.startsWith("/api/") && !routeExists(l)) dead.push(`${f} → ${l}`)
  }
  assert.deepEqual(dead, [])
})
