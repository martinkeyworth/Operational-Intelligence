import { test } from "node:test"
import assert from "node:assert/strict"
import {
  canEditSplits,
  canViewTeamSplits,
  visibleSplitRows,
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

// Mirrors the live shape: Cosmin manages 5, Mario 2, Luke (HR) 2.
const rows = [
  { barberId: 2, name: "Mario", managerUserId: "cosmin", barberPct: 60 },
  { barberId: 6, name: "Rossco", managerUserId: "mario", barberPct: 60 },
  { barberId: 7, name: "Lewis", managerUserId: "mario", barberPct: 50 },
  { barberId: 10, name: "Logan", managerUserId: "luke", barberPct: 50 },
  { barberId: 14, name: "Martin", managerUserId: null, barberPct: 100 },
] as const

const mario: RuleUser = { ...base, id: "mario", isCompany: true, canViewDashboard: true, managesTeam: true }
const rossco: RuleUser = { ...base, id: "rossco-user", managesTeam: false }
const luke: RuleUser = { ...base, id: "luke", isCompany: true, canViewDashboard: true, isHrLead: true, managesTeam: true }
const martin: RuleUser = { ...base, id: "martin", isCompany: true, canViewDashboard: true, isOwner: true }

const navHrefs = (u: RuleUser) =>
  buildNavSections({ ...u, name: "x", email: "x@y" } as never).flatMap((s) => s.items.map((i) => i.href))

test("splits: manager sees only own direct reports", () => {
  assert.equal(canViewTeamSplits(mario), true)
  assert.deepEqual(visibleSplitRows(mario, rows).map((r) => r.name), ["Rossco", "Lewis"])
})

test("splits: manager cannot edit, and gets the read-only link not the edit page", () => {
  assert.equal(canEditSplits(mario), false)
  const hrefs = navHrefs(mario)
  assert.ok(hrefs.includes("/team/splits"))
  assert.ok(!hrefs.includes("/admin/splits"))
})

test("splits: staff who manage nobody see no one else's split", () => {
  assert.equal(canViewTeamSplits(rossco), false)
  assert.equal(canEditSplits(rossco), false)
  assert.deepEqual(visibleSplitRows(rossco, rows), [])
  const hrefs = navHrefs(rossco)
  assert.ok(!hrefs.includes("/team/splits") && !hrefs.includes("/admin/splits"))
})

test("splits: a user with no id never matches null-manager rows", () => {
  assert.deepEqual(visibleSplitRows({ ...base, id: "", managesTeam: true }, rows), [])
})

test("splits: HR lead and owners can edit everyone's and get the Profit splits link", () => {
  for (const u of [luke, martin]) {
    assert.equal(canEditSplits(u), true)
    assert.equal(visibleSplitRows(u, rows).length, rows.length)
    const hrefs = navHrefs(u)
    assert.ok(hrefs.includes("/admin/splits"))
    assert.ok(!hrefs.includes("/team/splits"))
  }
})

test("splits: filtering never changes the underlying data", () => {
  const snapshot = JSON.stringify(rows)
  for (const u of [mario, rossco, luke, martin]) {
    const out = visibleSplitRows(u, rows)
    for (const r of out) {
      const src = rows.find((x) => x.barberId === r.barberId)
      assert.deepEqual(r, src)
    }
  }
  assert.equal(JSON.stringify(rows), snapshot)
})
