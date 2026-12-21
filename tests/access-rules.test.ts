import { test } from "node:test"
import assert from "node:assert/strict"
import {
  canManageApprentice,
  canOpenSite,
  canRecordApprenticeHours,
  canSeeHolidayApprovals,
  canUsePayAdmin,
  canViewLeadership,
  isAdminUser,
  isManagerRole,
  isSiteManager,
  type RuleUser,
} from "@/lib/access-rules"
import { buildNavSections } from "@/lib/nav"

const base: RuleUser = {
  id: "u",
  isCompany: false,
  isOwner: false,
  isHrLead: false,
  canViewDashboard: false,
  managesTeam: false,
  siteManagerSiteIds: [],
}

const apprentice: RuleUser = { ...base, id: "apprentice" }
const managerA: RuleUser = { ...base, id: "managerA", managesTeam: true, siteManagerSiteIds: [2] }
const managerB: RuleUser = { ...base, id: "managerB", managesTeam: true, siteManagerSiteIds: [3] }
const luke: RuleUser = { ...base, id: "luke", isCompany: true, isHrLead: true, canViewDashboard: true }
const owner: RuleUser = { ...base, id: "martin", isCompany: true, isOwner: true, canViewDashboard: true }

test("barber/apprentice is refused leadership, sites, admin, pay admin and approvals", () => {
  assert.equal(canViewLeadership(apprentice), false)
  assert.equal(isAdminUser(apprentice), false)
  assert.equal(canUsePayAdmin(apprentice), false)
  assert.equal(isSiteManager(apprentice), false)
  assert.equal(canSeeHolidayApprovals(apprentice), false)
  assert.equal(canOpenSite(apprentice, 2), false, "working at a site is not managing it")
})

test("apprentice cannot open their own HR report (pay admin only)", () => {
  assert.equal(canUsePayAdmin(apprentice), false)
})

test("site manager: own site + approvals, but no pay/wages/compliance admin", () => {
  assert.equal(canOpenSite(managerA, 2), true)
  assert.equal(canOpenSite(managerA, 3), false)
  assert.equal(canSeeHolidayApprovals(managerA), true)
  assert.equal(canUsePayAdmin(managerA), false)
  assert.equal(canViewLeadership(managerA), false)
  assert.equal(isAdminUser(managerA), false)
})

// Mario-equivalent: company leadership with dashboard access who manages a team, not HR.
const brandOps: RuleUser = {
  ...base,
  id: "mario",
  email: "mario@lessthanzerobarbers.com",
  isCompany: true,
  canViewDashboard: true,
  managesTeam: true,
}
// A line manager who is neither a leader nor running a site.
const lineManager: RuleUser = { ...base, id: "lm", email: "lm@example.com", managesTeam: true }

test("Brand/Ops leader: rota link in My actions, hours/wages HR-only", () => {
  const sections = buildNavSections(brandOps as never)
  const hrefs = (sections.find((s) => s.id === "actions")?.items ?? []).map((i) => i.href)
  const peopleHrefs = (sections.find((s) => s.id === "people")?.items ?? []).map((i) => i.href)
  assert.ok(peopleHrefs.includes("/people/rota"), "the five leaders see the rota under People")
  assert.ok(!hrefs.includes("/team/hours"), "hours are HR only")
  assert.equal(canRecordApprenticeHours(brandOps), false)
  assert.equal(canUsePayAdmin(brandOps), false)
  assert.equal(canManageApprentice(brandOps, { siteId: 99, active: true }), true)
})

test("a line manager without a site gets no rota link and no rota access", () => {
  const hrefs = buildNavSections(lineManager as never).flatMap((s) => s.items.map((i) => i.href))
  assert.ok(!hrefs.includes("/people/rota"))
  assert.ok(!hrefs.includes("/team/rota"))
  assert.equal(canManageApprentice(lineManager, { siteId: 1, active: true }), false)
})

test("HR (owners + Luke) see hours and can record them", () => {
  for (const u of [owner, luke]) {
    const hrefs = (buildNavSections(u as never).find((s) => s.id === "actions")?.items ?? []).map((i) => i.href)
    const peopleHrefs = (buildNavSections(u as never).find((s) => s.id === "people")?.items ?? []).map((i) => i.href)
    assert.ok(hrefs.includes("/team/hours"))
    assert.ok(peopleHrefs.includes("/people/rota"))
    assert.equal(canRecordApprenticeHours(u), true)
  }
  assert.equal(canRecordApprenticeHours(managerA), false)
})

test("only the apprentice's site manager (or the five leaders) can edit the rota", () => {
  const siteA = { ...managerA, managedSiteIds: [1] }
  const siteB = { ...managerB, managedSiteIds: [2] }
  const person = { siteId: 1, active: true }
  assert.equal(canManageApprentice(siteA, person), true)
  assert.equal(canManageApprentice(siteB, person), false)
  assert.equal(canManageApprentice(apprentice, person), false)
  assert.equal(canManageApprentice(luke, person), true)
  assert.equal(canManageApprentice(siteA, { ...person, active: false }), false)
})

test("HR (owners + Luke) get pay admin", () => {
  assert.equal(canUsePayAdmin(owner), true)
  assert.equal(canUsePayAdmin(luke), true)
})

test("Manager role detection", () => {
  assert.equal(isManagerRole("Site Manager"), true)
  assert.equal(isManagerRole("Barber"), false)
  assert.equal(isManagerRole(null), false)
})

test("barber nav shows only today's data, My actions and My development", () => {
  const sections = buildNavSections({ ...apprentice, isBarber: true, hasBarberRecord: true })
  const hrefs = sections.flatMap((s) => [s.href, ...s.items.map((i) => i.href)])
  const banned = ["/sites", "/functions", "/governance", "/reports", "/admin", "/data-entry", "/my-site", "/approvals", "/team/hours", "/team/rota"]
  for (const b of banned)
    assert.ok(!hrefs.some((h) => h === b || h.startsWith(`${b}/`)), `barber nav must not include ${b}`)
  assert.ok(!hrefs.includes("/"), "barber nav must not include Group overview")
})

test("payslips: apprentice self + HR only; site manager and other leaders blocked", async () => {
  const { canViewPayslips, canAddPayslips } = await import("../lib/access-rules")
  const apprentice = { userId: "appr-1" }
  const self = { id: "appr-1", email: "appr@gmail.com", isOwner: false, isCompany: false, canViewDashboard: false, leadAreas: [] }
  const martin = { id: "m", email: "martin@lessthanzerobarbers.com", isOwner: true, isCompany: true, canViewDashboard: true, leadAreas: [] }
  const luke = { id: "l", email: "luke@lessthanzerobarbers.com", isOwner: false, isCompany: true, canViewDashboard: true, leadAreas: ["HR"], isHrLead: true }
  const mario = { id: "ma", email: "mario@lessthanzerobarbers.com", isOwner: false, isCompany: true, canViewDashboard: true, leadAreas: ["Marketing"], siteManagerSiteIds: [2] }
  const siteMgr = { id: "s", email: "heyuprossco@gmail.com", isOwner: false, isCompany: false, canViewDashboard: false, leadAreas: [], siteManagerSiteIds: [2] }
  assert.equal(canViewPayslips(self as never, apprentice), true)
  assert.equal(canViewPayslips(martin as never, apprentice), true)
  assert.equal(canViewPayslips(luke as never, apprentice), true)
  assert.equal(canViewPayslips(mario as never, apprentice), false)
  assert.equal(canViewPayslips(siteMgr as never, apprentice), false)
  assert.equal(canViewPayslips(siteMgr as never, { userId: null }), false)
  assert.equal(canAddPayslips(self as never), false)
  assert.equal(canAddPayslips(luke as never), true)
  assert.equal(canAddPayslips(mario as never), false)
})
