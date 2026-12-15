import { test } from "node:test"
import assert from "node:assert/strict"
import {
  canManageApprentice,
  canOpenSite,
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

test("only an apprentice's own manager (or HR) can edit rota/hours", () => {
  const person = { managerUserId: "managerA", active: true }
  assert.equal(canManageApprentice(managerA, person), true)
  assert.equal(canManageApprentice(managerB, person), false)
  assert.equal(canManageApprentice(apprentice, person), false)
  assert.equal(canManageApprentice(luke, person), true)
  assert.equal(canManageApprentice(managerA, { ...person, active: false }), false)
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
