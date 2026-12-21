// Client-safe rules for the People tab (directory + person record).
// Navigation consolidation only: every rule here mirrors an access rule that
// already existed on the pages the People tab replaces.
//  - HR (owners + HR lead): everyone.
//  - Team admins (company + dashboard): everyone, as on the old /admin/team roster.
//  - Line managers: their direct reports; site managers: apprentices at sites they run
//    (the existing rota rule).
//  - Everyone else: their own record only.

import { canManageApprentice, isAdminUser, isHrUser, type RuleUser } from "./access-rules"

export type DirectoryPerson = {
  id: number
  name: string
  role: string
  siteId: number
  siteName: string
  managerUserId: string | null
  managerName: string | null
  userId: string | null
  active: boolean
  suspended: boolean
  isApprentice: boolean
}

export type PersonLevel = "hr" | "admin" | "manager" | "self"

export type PersonStatus = "Active" | "Inactive" | "Suspended"

export function personStatus(p: Pick<DirectoryPerson, "active" | "suspended">): PersonStatus {
  if (p.suspended) return "Suspended"
  return p.active ? "Active" : "Inactive"
}

export function personLevel(
  viewer: RuleUser,
  person: Pick<DirectoryPerson, "id" | "userId" | "managerUserId" | "siteId" | "isApprentice" | "active">,
  ownBarberId: number | null,
): PersonLevel | null {
  if (isHrUser(viewer)) return "hr"
  if (isAdminUser(viewer)) return "admin"
  if ((person.userId != null && person.userId === viewer.id) || person.id === ownBarberId) return "self"
  if (viewer.id && person.managerUserId === viewer.id) return "manager"
  if (person.isApprentice && canManageApprentice(viewer, { siteId: person.siteId, active: person.active })) {
    return "manager"
  }
  return null
}

export function visibleDirectory(
  viewer: RuleUser,
  people: readonly DirectoryPerson[],
  ownBarberId: number | null,
): (DirectoryPerson & { level: PersonLevel; status: PersonStatus })[] {
  const out: (DirectoryPerson & { level: PersonLevel; status: PersonStatus })[] = []
  for (const p of people) {
    const level = personLevel(viewer, p, ownBarberId)
    if (level) out.push({ ...p, level, status: personStatus(p) })
  }
  return out
}

/** Legacy URLs that now live under People. Returns null when there is no People home. */
export function peopleRedirectFor(path: string, query: Record<string, string | undefined> = {}): string | null {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) if (v) qs.set(k, v)
  const suffix = qs.toString() ? `?${qs.toString()}` : ""
  if (path === "/admin/team") return "/people"
  const member = path.match(/^\/admin\/team\/(\d+)$/)
  if (member) return `/people/${member[1]}`
  if (path === "/team/rota") return `/people/rota${suffix}`
  return null
}
