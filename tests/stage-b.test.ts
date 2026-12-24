import { test } from "node:test"
import assert from "node:assert/strict"
import {
  londonToday,
  addDaysIso,
  weekEndingFor,
  lastWeekEndingOn,
  previousWeekEnding,
  weekDates,
  currentWeekEnding,
  mostRecentWeekEnding,
} from "@/lib/dates-shared"
import { meHubCards, thisWeekVisible, groupThisWeek, weekState } from "@/lib/hubs-shared"
import { buildNavSections, type NavUser } from "@/lib/nav"

// ---------------------------------------------------------------- dates

test("londonToday follows the UK wall clock across BST/GMT", () => {
  assert.equal(londonToday(new Date("2026-03-29T23:30:00Z")), "2026-03-30") // BST
  assert.equal(londonToday(new Date("2026-10-25T23:30:00Z")), "2026-10-25") // GMT
  assert.equal(londonToday(new Date("2026-12-31T23:59:00Z")), "2026-12-31")
})

test("addDaysIso never skips or repeats a day over DST", () => {
  assert.equal(addDaysIso("2026-03-28", 1), "2026-03-29")
  assert.equal(addDaysIso("2026-03-29", 1), "2026-03-30")
  assert.equal(addDaysIso("2026-10-24", 1), "2026-10-25")
  assert.equal(addDaysIso("2026-10-25", 1), "2026-10-26")
  assert.equal(addDaysIso("2026-12-31", 1), "2027-01-01")
})

test("weeks are Sunday–Saturday keyed by the Saturday", () => {
  assert.equal(weekEndingFor("2026-12-20"), "2026-12-26") // Sunday
  assert.equal(weekEndingFor("2026-12-19"), "2026-12-19") // Saturday
  assert.equal(weekEndingFor("2026-12-24"), "2026-12-26")
  assert.equal(lastWeekEndingOn("2026-12-20"), "2026-12-19")
  assert.equal(lastWeekEndingOn("2026-12-19"), "2026-12-19")
  assert.equal(previousWeekEnding("2026-12-26"), "2026-12-19")
  assert.deepEqual(weekDates("2026-12-26"), [
    "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26",
  ])
})

test("current vs most-recent week around Saturday midnight (UK)", () => {
  const satEvening = new Date("2026-12-19T22:00:00Z")
  const sunEarly = new Date("2026-12-20T00:30:00Z")
  assert.equal(currentWeekEnding(satEvening), "2026-12-19")
  assert.equal(mostRecentWeekEnding(satEvening), "2026-12-19")
  assert.equal(currentWeekEnding(sunEarly), "2026-12-26")
  assert.equal(mostRecentWeekEnding(sunEarly), "2026-12-19")
  // BST: 23:30Z Saturday 4 Apr is already Sunday 00:30 in London.
  assert.equal(currentWeekEnding(new Date("2026-04-04T23:30:00Z")), "2026-04-11")
})

test("month end, year end and leap year", () => {
  assert.equal(addDaysIso("2028-02-28", 1), "2028-02-29") // leap
  assert.equal(addDaysIso("2027-02-28", 1), "2027-03-01")
  assert.equal(weekEndingFor("2028-02-27"), "2028-03-04")
  assert.equal(weekEndingFor("2026-12-28"), "2027-01-02") // week spans year end
  assert.equal(previousWeekEnding("2027-01-02"), "2026-12-26")
  assert.equal(weekEndingFor("2026-04-30"), "2026-05-02")
})

test("London vs UTC midnight", () => {
  // 00:30 BST on 1 Jul is still 30 Jun in UTC
  assert.equal(londonToday(new Date("2026-06-30T23:30:00Z")), "2026-07-01")
  // GMT: London equals UTC
  assert.equal(londonToday(new Date("2026-01-01T00:10:00Z")), "2026-01-01")
  assert.equal(londonToday(new Date("2025-12-31T23:50:00Z")), "2025-12-31")
})

test("no weekEnding/londonToday helper definitions outside lib/dates-shared.ts", () => {
  const { execSync } = require("node:child_process") as typeof import("node:child_process")
  const out = execSync(
    String.raw`grep -rnE "(function|const) +(londonToday|todayLondon|ukToday|weekEndingFor|weekEndingOf|getWeekEnding|currentWeekEnding|saturdayOf|weekEndingFromDate)\b *[=(<]" lib app components --include=*.ts --include=*.tsx || true`,
    { encoding: "utf8" },
  )
  // Aliases of, or calls to, the shared helpers are allowed; only reimplementations fail.
  const delegatesToShared = /=\s*(weekEndingFor|londonToday|previousWeekEnding)\b/
  const offenders = out
    .split("\n")
    .filter((l) => l && !l.startsWith("lib/dates-shared.ts") && !delegatesToShared.test(l))
  assert.deepEqual(offenders, [])
})

// ---------------------------------------------------------------- hubs

const emptyWork = {
  assigned: [], submissions: [], payslipTasks: [], holidays: [], takings: [], confirmations: [], unrouted: [],
}

test("Me hub: barber sees takings; non-barber does not; unrouted only when non-empty", () => {
  const barber = meHubCards(emptyWork, { isBarber: true, hasBarberRecord: true, managesTeam: false, canViewDashboard: false })
  assert.ok(barber.some((c) => c.key === "takings"))
  assert.ok(!barber.some((c) => c.key === "team"))
  assert.ok(!barber.some((c) => c.key === "unrouted"))

  const lead = meHubCards(
    { ...emptyWork, unrouted: [{ key: "u1", title: "x", detail: "", href: null }] },
    { isBarber: false, hasBarberRecord: false, managesTeam: false, canViewDashboard: true },
  )
  assert.ok(!lead.some((c) => c.key === "takings"))
  assert.ok(lead.some((c) => c.key === "team"))
  assert.equal(lead.find((c) => c.key === "unrouted")?.count, 1)
})

test("Me hub: actions overdue first, capped at 5, count is the full total", () => {
  const assigned = Array.from({ length: 7 }, (_, i) => ({
    id: i + 1, title: `A${i + 1}`, areaLabel: "RTB", dueDate: `2026-12-${10 + i}`, overdue: i === 6,
  }))
  const card = meHubCards({ ...emptyWork, assigned }, { isBarber: false, hasBarberRecord: false, managesTeam: false, canViewDashboard: false })
    .find((c) => c.key === "actions")!
  assert.equal(card.count, 7)
  assert.equal(card.items.length, 5)
  assert.equal(card.items[0].key, "action-7")
})

const items = [
  { key: "t1", category: "Takings", label: "Soresby takings", detail: "", submitted: true, awaitingConfirmation: false, siteId: 1 },
  { key: "t2", category: "Takings", label: "Cavendish takings", detail: "", submitted: false, awaitingConfirmation: false, siteId: 2 },
  { key: "c2", category: "Confirmation", label: "Cavendish confirm", detail: "", submitted: false, awaitingConfirmation: true, siteId: 2 },
  { key: "k1", category: "KPI", label: "Marketing — social & reviews", detail: "", submitted: false, awaitingConfirmation: false, siteId: null },
  { key: "k2", category: "KPI", label: "HR — weekly KPIs", detail: "", submitted: false, awaitingConfirmation: false, siteId: null },
]

test("This week: dashboard sees all; site manager own sites; lead own group items", () => {
  assert.equal(thisWeekVisible(items, { email: "x@y", canViewDashboard: true, siteIds: [] }).length, 5)
  const rossco = thisWeekVisible(items, { email: "heyuprossco@gmail.com", canViewDashboard: false, siteIds: [2] })
  assert.deepEqual(rossco.map((i) => i.key), ["t2", "c2"])
  const mario = thisWeekVisible(items, { email: "mario@lessthanzerobarbers.com", canViewDashboard: false, siteIds: [] })
  assert.deepEqual(mario.map((i) => i.key), ["k1"])
  const luke = thisWeekVisible(items, { email: "luke@lessthanzerobarbers.com", canViewDashboard: false, siteIds: [] })
  assert.deepEqual(luke.map((i) => i.key), ["k2"])
  assert.equal(thisWeekVisible(items, { email: "nobody@example.com", canViewDashboard: false, siteIds: [] }).length, 0)
})

test("This week: states and grouping put attention items first", () => {
  assert.equal(weekState(items[1], false), "outstanding")
  assert.equal(weekState(items[1], true), "overdue")
  assert.equal(weekState(items[2], true), "awaiting-confirmation")
  const groups = groupThisWeek(items, true)
  assert.deepEqual(groups.map((g) => g.category), ["Takings", "Confirmation", "KPI"])
  const takings = groups[0]
  assert.equal(takings.total, 2)
  assert.equal(takings.done, 1)
  assert.equal(takings.items[0].state, "overdue")
  assert.equal(takings.items[0].chased, true)
  assert.equal(takings.items[1].chased, false) // submitted
  const confirmedSite = groupThisWeek([{ ...items[1], confirmed: true }], true)[0].items[0]
  assert.equal(confirmedSite.chased, false) // confirmed is never chased
})

// ---------------------------------------------------------------- nav per role

const roles: Record<string, NavUser> = {
  barber: { email: "logan@example.com", isBarber: true, hasBarberRecord: true },
  siteManager: { email: "heyuprossco@gmail.com", isBarber: true, hasBarberRecord: true, managedSiteIds: [2], siteManagerSiteIds: [2], managesTeam: true },
  hrLead: { email: "luke@lessthanzerobarbers.com", isCompany: true, isHrLead: true, canViewDashboard: true, hasBarberRecord: true },
  owner: { email: "martin@lessthanzerobarbers.com", isCompany: true, isOwner: true, canViewDashboard: true, hasBarberRecord: true },
}

for (const [role, user] of Object.entries(roles)) {
  test(`nav (${role}): hubs first, unique section ids, no duplicate hrefs in a section`, () => {
    const sections = buildNavSections(user)
    assert.equal(sections[0].id, "hubs")
    const leader = role === "hrLead" || role === "owner"
    assert.deepEqual(
      sections[0].items.map((i) => i.href),
      ["/me", "/this-week", "/my-holidays", "/content-upload", ...(leader ? ["/content-upload/queue"] : [])],
    )
    const ids = sections.map((s) => s.id)
    assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids.join(",")}`)
    for (const s of sections) {
      const hrefs = s.items.map((i) => i.href)
      assert.equal(new Set(hrefs).size, hrefs.length, `duplicate href in ${s.id}`)
    }
    for (const old of ["raid", "feeds", "automation"]) assert.ok(!ids.includes(old), `${old} should be in programme`)
  })
}

test("nav: Programme only for roles allowed to see RAID/feeds/automation", () => {
  const ownerProg = buildNavSections(roles.owner).find((s) => s.id === "programme")
  assert.ok(ownerProg)
  const groups = new Set(ownerProg!.items.map((i) => i.group))
  for (const g of ["RAID", "Data feeds", "Automation"]) assert.ok(groups.has(g), `owner missing ${g}`)
  assert.equal(buildNavSections(roles.barber).find((s) => s.id === "programme"), undefined)
})
