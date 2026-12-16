// Client-safe access predicates shared by pages, server actions and tests.
// Pure functions only: no database, no session — callers pass the facts in.

import { isRotaLeaderEmail } from "./access-types"

export type RuleUser = {
  id: string
  email?: string
  /** Sites this user runs (resolved for non-dashboard users and owners). */
  managedSiteIds?: number[]
  isCompany: boolean
  isOwner: boolean
  isHrLead: boolean
  canViewDashboard: boolean
  managesTeam?: boolean
  /** Sites this non-dashboard user runs (named manager or Manager role). */
  siteManagerSiteIds?: number[]
}

/** HR = the owners (Martin, Cosmin) plus the HR lead (Luke). */
export function isHrUser(user: RuleUser): boolean {
  return Boolean(user.isOwner || user.isHrLead)
}

/** Edit any barber's % split (Profit Split page): HR only. */
export function canEditSplits(user: RuleUser): boolean {
  return isHrUser(user)
}

/** Any split view at all: HR, or a manager with active direct reports. */
export function canViewTeamSplits(user: RuleUser): boolean {
  return isHrUser(user) || Boolean(user.managesTeam)
}

/**
 * Split rows a user may see. HR see everyone; a manager sees only barbers
 * whose manager_user_id is them; everyone else sees nothing. Never mutates.
 */
export function visibleSplitRows<T extends { managerUserId: string | null }>(
  user: RuleUser,
  rows: readonly T[],
): T[] {
  if (isHrUser(user)) return [...rows]
  if (!user.managesTeam || !user.id) return []
  return rows.filter((r) => r.managerUserId === user.id)
}

/** Admin pages: company-domain users with dashboard access. */
export function isAdminUser(user: RuleUser): boolean {
  return user.isCompany && user.canViewDashboard
}

/** Leadership, sites overview, functional areas, governance and reports. */
export function canViewLeadership(user: RuleUser): boolean {
  return user.canViewDashboard
}

/** A non-dashboard user who runs at least one site. */
export function isSiteManager(user: RuleUser): boolean {
  if (user.canViewDashboard) return false
  return (user.siteManagerSiteIds?.length ?? 0) > 0
}

/** Weekly site check / site page for one site. Working at a site is not enough. */
export function canOpenSite(user: RuleUser, siteId: number): boolean {
  if (user.canViewDashboard) return true
  if (!siteId) return false
  return (user.siteManagerSiteIds ?? []).includes(siteId)
}

export function canSeeHolidayApprovals(user: RuleUser): boolean {
  return user.canViewDashboard || Boolean(user.managesTeam) || isSiteManager(user)
}

/** Pay rates, wages, compliance, audit trail, HR report and exports. */
export function canUsePayAdmin(user: RuleUser): boolean {
  return isHrUser(user)
}

/** HR plus the five named leaders see every apprentice's rota. */
export function isRotaLeader(user: RuleUser): boolean {
  return isHrUser(user) || isRotaLeaderEmail(user.email)
}

function siteIdsRun(user: RuleUser): number[] {
  return user.managedSiteIds ?? user.siteManagerSiteIds ?? []
}

/**
 * Rota for one apprentice (operational): the five leaders, or the manager of
 * the site that apprentice works at. Line management alone is not enough.
 */
export function canManageApprentice(
  user: RuleUser,
  person: { siteId: number | null; active: boolean },
): boolean {
  if (!person.active) return false
  if (isRotaLeader(user)) return true
  return person.siteId != null && siteIdsRun(user).includes(person.siteId)
}

/** Whether "Apprentice rota" should appear at all for this user. */
export function canSeeApprenticeRota(user: RuleUser): boolean {
  return isRotaLeader(user) || siteIdsRun(user).length > 0
}

/**
 * Payslips sit in the apprentice's own record: the apprentice themselves and
 * HR only. Site managers and the other leaders get the rota, never payslips.
 */
export function canViewPayslips(user: RuleUser, person: { userId: string | null }): boolean {
  if (isHrUser(user)) return true
  return person.userId != null && person.userId === user.id
}

/** Only HR adds payslips to an apprentice's record. */
export function canAddPayslips(user: RuleUser): boolean {
  return isHrUser(user)
}

/** Add, edit, delete, import and attach/replace PDFs: HR only. */
export function canManagePayslips(user: RuleUser | null): boolean {
  return user != null && isHrUser(user)
}

/** PDF download follows exactly the same rule as seeing the payslip. Anonymous: never. */
export function canDownloadPayslipPdf(user: RuleUser | null, person: { userId: string | null }): boolean {
  return user != null && canViewPayslips(user, person)
}

/**
 * What payslip search may return: HR every payslip, a person their own only,
 * everyone else nothing (not even a count, so existence never leaks).
 */
export function payslipSearchScope(
  user: RuleUser | null,
  ownBarberId: number | null,
): { kind: "all" } | { kind: "own"; barberId: number } | { kind: "none" } {
  if (!user) return { kind: "none" }
  if (isHrUser(user)) return { kind: "all" }
  if (ownBarberId != null) return { kind: "own", barberId: ownBarberId }
  return { kind: "none" }
}

/** Weekly hours and wages feed pay, so only HR records or confirms them (Martin, Dec 2026). */
export function canRecordApprenticeHours(user: RuleUser): boolean {
  return isHrUser(user)
}

/** A non-dashboard user's barber row marks them as a site manager. */
export function isManagerRole(role: string | null | undefined): boolean {
  return /manager/i.test(role ?? "")
}
