// Client-safe access predicates shared by pages, server actions and tests.
// Pure functions only: no database, no session — callers pass the facts in.

export type RuleUser = {
  id: string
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
  return user.isOwner || user.isHrLead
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

/** Rota / hours for one apprentice: HR, or that apprentice's own manager. */
export function canManageApprentice(
  user: RuleUser,
  person: { managerUserId: string | null; active: boolean },
): boolean {
  if (isHrUser(user)) return true
  return person.active && person.managerUserId === user.id
}

/** A non-dashboard user's barber row marks them as a site manager. */
export function isManagerRole(role: string | null | undefined): boolean {
  return /manager/i.test(role ?? "")
}
