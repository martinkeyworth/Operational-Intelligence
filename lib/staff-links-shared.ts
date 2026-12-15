// Client-safe staff-link access rules. Pure functions — no DB, no session.

export const STAFF_LINK_LEVELS = ["team", "manager", "admin"] as const
export type StaffLinkLevel = (typeof STAFF_LINK_LEVELS)[number]

export const STAFF_LINK_LEVEL_LABELS: Record<StaffLinkLevel, string> = {
  team: "Team member",
  manager: "Manager",
  admin: "Admin / HR",
}

export type StaffLinkViewer = {
  isCompany?: boolean
  isOwner?: boolean
  isHrLead?: boolean
  canViewDashboard?: boolean
  managesTeam?: boolean
  siteManagerSiteIds?: number[]
}

export type StaffLink = {
  id: number
  label: string
  url: string
  description: string | null
  sortOrder: number
  enabled: boolean
  minLevel: StaffLinkLevel
}

export function isStaffLinkLevel(value: unknown): value is StaffLinkLevel {
  return typeof value === "string" && (STAFF_LINK_LEVELS as readonly string[]).includes(value)
}

/** Highest staff-link level the viewer reaches. Mirrors the stage 1/2 rules:
 *  admin/HR = admin users (company + dashboard) or HR (owners + HR lead);
 *  manager = leadership, line managers, or site managers. */
export function staffLinkLevelFor(user: StaffLinkViewer): StaffLinkLevel {
  if ((user.isCompany && user.canViewDashboard) || user.isOwner || user.isHrLead) return "admin"
  if (user.canViewDashboard || user.managesTeam || (user.siteManagerSiteIds?.length ?? 0) > 0) {
    return "manager"
  }
  return "team"
}

export function canSeeStaffLink(user: StaffLinkViewer, link: Pick<StaffLink, "enabled" | "minLevel">): boolean {
  if (!link.enabled) return false
  const rank = STAFF_LINK_LEVELS.indexOf(staffLinkLevelFor(user))
  const required = STAFF_LINK_LEVELS.indexOf(link.minLevel)
  return required >= 0 && rank >= required
}

/** Only absolute http(s) URLs are allowed — never javascript:, data:, etc. */
export function normaliseStaffLinkUrl(raw: string): string | null {
  const value = raw.trim()
  if (!value || value.length > 500) return null
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" && url.protocol !== "http:") return null
    return url.toString()
  } catch {
    return null
  }
}

export function staffLinkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}
