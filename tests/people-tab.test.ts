import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import {
  personLevel,
  personStatus,
  peopleRedirectFor,
  groupRotaBySite,
  rotaCell,
  rotaPageMode,
  visibleDirectory,
  type DirectoryPerson,
} from "../lib/people-tab-shared"
import type { RuleUser } from "../lib/access-rules"

const person = (over: Partial<DirectoryPerson>): DirectoryPerson => ({
  id: 1,
  name: "Test Person",
  role: "Barber",
  siteId: 1,
  siteName: "Soresby",
  managerUserId: null,
  managerName: null,
  userId: null,
  active: true,
  suspended: false,
  isApprentice: false,
  ...over,
})

const people = [
  person({ id: 1, userId: "u-self", managerUserId: "u-mgr" }),
  person({ id: 2, userId: "u-other", managerUserId: "u-mgr" }),
  person({ id: 3, userId: "u-third", managerUserId: "u-elsewhere", siteId: 2 }),
  person({ id: 4, isApprentice: true, siteId: 3 }),
]

const flags = { isCompany: false, isOwner: false, isHrLead: false }
const staff: RuleUser = { ...flags, id: "u-self", email: "barber@example.com", canViewDashboard: false }
const manager: RuleUser = { ...flags, id: "u-mgr", email: "mgr@example.com", canViewDashboard: false }

test("staff see only their own record", () => {
  const seen = visibleDirectory(staff, people, 1)
  assert.deepEqual(seen.map((p) => p.id), [1])
  assert.equal(seen[0].level, "self")
})

test("line managers see their direct reports and nobody else", () => {
  const seen = visibleDirectory(manager, people, null)
  assert.deepEqual(seen.map((p) => p.id).sort(), [1, 2])
  assert.ok(seen.every((p) => p.level === "manager"))
})

test("site managers see apprentices at the sites they run (existing rota rule)", () => {
  const siteMgr: RuleUser = { ...flags, id: "u-site", email: "site@example.com", canViewDashboard: false, siteManagerSiteIds: [3] }
  assert.equal(personLevel(siteMgr, people[3], null), "manager")
  assert.equal(personLevel(siteMgr, people[0], null), null)
})

test("HR sees everyone", () => {
  const hr: RuleUser = { ...flags, id: "u-hr", email: "luke@lessthanzerobarbers.com", canViewDashboard: true, isHrLead: true }
  const seen = visibleDirectory(hr, people, null)
  assert.equal(seen.length, people.length)
  assert.ok(seen.every((p) => p.level === "hr"))
})

test("status labels", () => {
  assert.equal(personStatus({ active: true, suspended: false }), "Active")
  assert.equal(personStatus({ active: false, suspended: false }), "Inactive")
  assert.equal(personStatus({ active: false, suspended: true }), "Suspended")
})

test("old URLs map to People", () => {
  assert.equal(peopleRedirectFor("/admin/team"), "/people")
  assert.equal(peopleRedirectFor("/admin/team/17"), "/people/17")
  assert.equal(peopleRedirectFor("/team/rota", { barber: "17", week: "2026-12-26" }), "/people/rota?barber=17&week=2026-12-26")
  assert.equal(peopleRedirectFor("/team/rota"), "/people/rota")
  assert.equal(peopleRedirectFor("/pay-oversight"), null)
})

test("rota grid: Jake's pattern under LTZ Soresby, people without a rota not omitted", () => {
  const people = [
    person({ id: 17, name: "Jake Wright", siteName: "LTZ Soresby", isApprentice: true }),
    person({ id: 15, name: "Ellis Siddall", siteName: "LTZ Soresby" }),
    person({ id: 6, name: "Rossco", siteName: "F.AF Cavendish" }),
    person({ id: 11, name: "Leland", siteName: "F.AF Cavendish", active: false }),
  ]
  const groups = groupRotaBySite(people)
  assert.deepEqual(
    groups.map((g) => [g.site, g.people.map((p) => p.name)]),
    [
      ["F.AF Cavendish", ["Rossco"]],
      ["LTZ Soresby", ["Ellis Siddall", "Jake Wright"]],
    ],
  )
})

test("rota grid cells", () => {
  const base = { shift: null, shiftMins: 0, source: "pattern" as const, leave: null }
  assert.deepEqual(rotaCell({ ...base, shift: { start: "10:00", end: "13:30" }, shiftMins: 210 }), {
    kind: "working",
    text: "10:00–13:30",
  })
  assert.deepEqual(rotaCell(base), { kind: "off", text: "Day off" })
  assert.deepEqual(rotaCell({ ...base, source: "none" }), { kind: "not-scheduled", text: "Not scheduled" })
  assert.equal(rotaCell({ ...base, shift: { start: "09:00", end: "17:00" }, shiftMins: 480, leave: "holiday" }).text, "Holiday")
  assert.equal(rotaCell({ ...base, leave: "sickness" }).text, "Sick")
})

test("rota page mode: grid by default for anyone who sees others, editor on ?barber=", () => {
  assert.equal(rotaPageMode({ hasBarberParam: false, visibleOthers: 11, ownIsApprentice: false }), "grid")
  assert.equal(rotaPageMode({ hasBarberParam: false, visibleOthers: 1, ownIsApprentice: false }), "grid")
  assert.equal(rotaPageMode({ hasBarberParam: true, visibleOthers: 11, ownIsApprentice: false }), "individual")
  assert.equal(rotaPageMode({ hasBarberParam: false, visibleOthers: 0, ownIsApprentice: true }), "individual")
  assert.equal(rotaPageMode({ hasBarberParam: false, visibleOthers: 0, ownIsApprentice: false }), "none")
})

test("rota page renders the grid and keeps the editor", () => {
  const page = readFileSync("app/people/rota/page.tsx", "utf8")
  assert.match(page, /<RotaGrid/)
  assert.match(page, /<RotaEditor/)
  assert.match(page, /loadDirectory\(\)/)
  assert.doesNotMatch(page, /viewable\.length > 1/)
  assert.doesNotMatch(readFileSync("components/people/rota-grid.tsx", "utf8"), /booksy/i)
})

test("no RAG wording on People pages", () => {
  for (const f of [
    "app/people/page.tsx",
    "app/people/[id]/page.tsx",
    "app/people/rota/page.tsx",
    "components/people/people-directory-list.tsx",
    "components/people/rota-grid.tsx",
  ]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /\bRAG\b/i, f)
  }
})

test("nav keeps hubs first and separate work queues", () => {
  const nav = readFileSync("lib/nav.ts", "utf8")
  const tabs = readFileSync("components/admin-tabs.tsx", "utf8")
  assert.ok(existsSync("app/pay-oversight/page.tsx"), "Pay Oversight queue kept as its own page")
  assert.match(tabs, /"\/admin\/compliance"/)
  assert.ok(nav.indexOf('id: "hubs"') < nav.indexOf('id: "people"'), "hubs stay first")
  assert.match(nav, /"\/people"/)
  assert.match(nav, /"\/people\/rota"/)
  assert.doesNotMatch(nav, /href: "\/team\/rota"/)
})
