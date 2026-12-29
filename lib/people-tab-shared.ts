// Client-safe rules for the People tab (directory + person record).
// Navigation consolidation only: every rule here mirrors an access rule that
// already existed on the pages the People tab replaces.
//  - HR (owners + HR lead): everyone.
//  - Team admins (company + dashboard): everyone, as on the old /admin/team roster.
//  - Line managers: their direct reports; site managers: apprentices at sites they run
//    (the existing rota rule).
//  - Everyone else: their own record only.

import { canManageApprentice, isAdminUser, isHrUser, type RuleUser } from "./access-rules"
import { employmentDisplayLabel, type EmploymentStatus } from "./people/employment-type-shared"

/** Directory/record label for a person's employment type. */
export const employmentLabelFor = (p: { employment?: EmploymentStatus | null; isApprentice?: boolean }): string =>
  employmentDisplayLabel(p.employment, p.isApprentice ?? false)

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
  /** Current employment type; unevidenced shows "No employment type recorded", never employed. */
  employment?: EmploymentStatus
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

export type RotaCellKind = "working" | "off" | "holiday" | "sick" | "not-scheduled"

type RotaCellDay = {
  shift: { start: string; end: string } | null
  shiftMins: number
  source: "pattern" | "change" | "none"
  leave: "holiday" | "sickness" | null
}

/** One day in the rota grid. A day with no saved pattern or change is "Not scheduled", never hidden. */
export function rotaCell(day: RotaCellDay): { kind: RotaCellKind; text: string } {
  if (day.leave === "holiday") return { kind: "holiday", text: "Holiday" }
  if (day.leave === "sickness") return { kind: "sick", text: "Sick" }
  if (day.shift && day.shiftMins > 0) return { kind: "working", text: `${day.shift.start}–${day.shift.end}` }
  if (day.source === "none") return { kind: "not-scheduled", text: "Not scheduled" }
  return { kind: "off", text: "Day off" }
}

/** Active people grouped by site (sites and names alphabetical). Inactive records are not on a rota. */
export function groupRotaBySite<T extends { active: boolean; siteName: string; name: string }>(
  people: readonly T[],
): { site: string; people: T[] }[] {
  const bySite = new Map<string, T[]>()
  for (const p of people) {
    if (!p.active) continue
    bySite.set(p.siteName, [...(bySite.get(p.siteName) ?? []), p])
  }
  return Array.from(bySite.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([site, list]) => ({ site, people: [...list].sort((a, b) => a.name.localeCompare(b.name)) }))
}

/**
 * Which /people/rota view to render.
 *  - ?barber= asks for one person's rota editor.
 *  - Anyone who can see other active people gets the week grid by site.
 *  - An apprentice who only sees themselves keeps their own rota page.
 */
export function rotaPageMode(opts: {
  hasBarberParam: boolean
  visibleOthers: number
  ownIsApprentice: boolean
}): "grid" | "individual" | "none" {
  if (opts.hasBarberParam) return "individual"
  if (opts.visibleOthers > 0) return "grid"
  if (opts.ownIsApprentice) return "individual"
  return "none"
}

// ---- People page status tabs (a view only — never separate records) --------------

export type PeopleTab = "all" | "apprentice" | "employed" | "self-employed" | "sublet"

export const PEOPLE_TABS: { key: PeopleTab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "apprentice", label: "Apprentices" },
  { key: "employed", label: "Employed" },
  { key: "self-employed", label: "Self-employed" },
  { key: "sublet", label: "Sublet" },
]

/**
 * The tab a person sits under, from their CURRENT status only (history stays on
 * the record). Apprentice is the is_apprentice flag and wins over the employment
 * type; an unevidenced type sits under "All" only, never guessed into a tab.
 */
export function currentStatusTab(p: { isApprentice: boolean; employmentKind: string | null }): Exclude<PeopleTab, "all"> | null {
  if (p.isApprentice) return "apprentice"
  if (p.employmentKind === "employed" || p.employmentKind === "self-employed" || p.employmentKind === "sublet") return p.employmentKind
  return null
}

export const inPeopleTab = (tab: PeopleTab, p: { isApprentice: boolean; employmentKind: string | null }): boolean =>
  tab === "all" || currentStatusTab(p) === tab
