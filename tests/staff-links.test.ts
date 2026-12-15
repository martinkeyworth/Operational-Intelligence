import { test } from "node:test"
import assert from "node:assert/strict"
import {
  canSeeStaffLink,
  normaliseStaffLinkUrl,
  staffLinkLevelFor,
  type StaffLinkViewer,
} from "@/lib/staff-links-shared"

const barber: StaffLinkViewer = { isCompany: false, canViewDashboard: false }
const siteManager: StaffLinkViewer = { canViewDashboard: false, siteManagerSiteIds: [2] }
const lineManager: StaffLinkViewer = { canViewDashboard: false, managesTeam: true }
const gmailLeader: StaffLinkViewer = { isCompany: false, canViewDashboard: true }
const admin: StaffLinkViewer = { isCompany: true, canViewDashboard: true }
const hrLead: StaffLinkViewer = { isHrLead: true }

const link = (minLevel: "team" | "manager" | "admin", enabled = true) => ({ minLevel, enabled })

test("levels follow the stage 1/2 access rules", () => {
  assert.equal(staffLinkLevelFor(barber), "team")
  assert.equal(staffLinkLevelFor(siteManager), "manager")
  assert.equal(staffLinkLevelFor(lineManager), "manager")
  assert.equal(staffLinkLevelFor(gmailLeader), "manager")
  assert.equal(staffLinkLevelFor(admin), "admin")
  assert.equal(staffLinkLevelFor(hrLead), "admin")
})

test("barbers only ever see team-level links", () => {
  assert.equal(canSeeStaffLink(barber, link("team")), true)
  assert.equal(canSeeStaffLink(barber, link("manager")), false)
  assert.equal(canSeeStaffLink(barber, link("admin")), false)
})

test("managers see team + manager links, not admin", () => {
  assert.equal(canSeeStaffLink(siteManager, link("manager")), true)
  assert.equal(canSeeStaffLink(siteManager, link("admin")), false)
})

test("admins see every level; disabled links are hidden from everyone", () => {
  assert.equal(canSeeStaffLink(admin, link("admin")), true)
  assert.equal(canSeeStaffLink(admin, link("team", false)), false)
})

test("unknown level fails closed", () => {
  assert.equal(canSeeStaffLink(admin, { enabled: true, minLevel: "owner" as never }), false)
})

test("only http(s) URLs are accepted", () => {
  assert.equal(normaliseStaffLinkUrl("https://chat.google.com"), "https://chat.google.com/")
  assert.equal(normaliseStaffLinkUrl("javascript:alert(1)"), null)
  assert.equal(normaliseStaffLinkUrl("drive.google.com"), null)
})
