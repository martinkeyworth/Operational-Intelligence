import "server-only"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { and, eq } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { user as userTable, barbers, sites } from "@/lib/db/schema"
import { hasOrCanClaimBarber } from "@/lib/team"
import {
  COMPANY_DOMAIN,
  isCompanyEmail,
  isOwnerEmail,
  isCeoEmail,
  CAPABILITY_LABELS,
  type Capabilities,
  type AccessUser,
} from "@/lib/access-types"
import { canOpenSite, canUsePayAdmin, isManagerRole } from "@/lib/access-rules"

// ---------------------------------------------------------------------------
// ACCESS CONTROL  —  single source of truth for who can see/do what.
//
// Rules:
//  - Anyone with an @lessthanzerobarbers.com email is a "company" user and,
//    by default, can view the executive dashboard.
//  - Everyone else is treated as a barber: weekly data input only, no dashboard.
//  - Company users carry capability flags that can be toggled on the Admin →
//    People page: View Dashboard, Barber, Training Lead, HR Lead, Social Media.
// ---------------------------------------------------------------------------

import { requirementsFor } from "@/lib/auth/first-run"
import { mustChangePassword, SET_OWN_PASSWORD_PATH } from "@/lib/auth/first-run-shared"

export { COMPANY_DOMAIN, isCompanyEmail, isOwnerEmail, CAPABILITY_LABELS }
export type { Capabilities, AccessUser }

/** Load the current signed-in user with capability flags, or null. */
export async function getAccessUser(): Promise<AccessUser | null> {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return null

  const [row] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.id, session.user.id))
  if (!row) return null

  // A suspended account is blocked from everything until un-suspended.
  // Returning null makes every protected surface fail closed (redirect to
  // sign-in), so this single check disables all access app-wide.
  if (row.suspendedAt) return null

  // A password an admin typed in must be replaced before the app can be used.
  // Logins with no requirement row (everyone who set their own) pass straight through.
  if (mustChangePassword(await requirementsFor(row.id))) redirect(SET_OWN_PASSWORD_PATH)

  const base: AccessUser = {
    id: row.id,
    name: row.name,
    email: row.email,
    isCompany: isCompanyEmail(row.email),
    isOwner: isOwnerEmail(row.email),
    leadAreas: parseLeadAreas(row.leadAreas),
    canViewDashboard: row.canViewDashboard,
    // The CEO (Martin) is not a submitting barber — he runs the board narrative,
    // not weekly takings. Force the Barber capability OFF for him regardless of
    // the stored flag so he is never shown the daily-input entry or counted as
    // an expected submitter. He keeps the Team Area via hasBarberRecord below.
    isBarber: isCeoEmail(row.email) ? false : row.isBarber,
    isTrainingLead: row.isTrainingLead,
    isHrLead: row.isHrLead,
    isSocialMedia: row.isSocialMedia,
  }

  // Non-dashboard site managers need their managed-site list to drive the "My
  // Site" experience; owners need it so their default landing can be their own
  // site (e.g. the COO who also runs a branch). Other dashboard users manage
  // every site implicitly and don't need it resolved.
  if (!base.canViewDashboard || base.isOwner) {
    base.managedSiteIds = await getManagedSiteIds(base)
  }

  // The sites a non-dashboard user actually runs — the same list that gates
  // /my-site and the site-scoped actions, so nav and direct URLs agree.
  if (!base.canViewDashboard) {
    base.siteManagerSiteIds = base.managedSiteIds ?? []
  }

  // Does this user have (or could they self-heal into) a barber record? This —
  // not the `isBarber` capability flag — gates the personal Team Area nav link,
  // so leadership who book holidays but aren't takings "barbers" (e.g. the CEO)
  // still see it. This is a READ-ONLY check: getAccessUser runs on every
  // authenticated request, so it must never write. The actual link/provision
  // write happens lazily on /team, the team actions, or the diagnostic page via
  // resolveBarberForUser — keeping the nav link and /team in agreement without
  // risking a write-on-read failure breaking every page.
  try {
    base.hasBarberRecord = await hasOrCanClaimBarber({
      id: row.id,
      name: row.name,
      email: row.email,
    })
  } catch {
    // Never let this gate break authentication for the whole app.
    base.hasBarberRecord = false
  }

  // Does this user manage anyone? A non-dashboard manager (e.g. a branch
  // manager) has no L&D nav section, so without this flag they have no way to
  // reach their direct reports' 1-2-1s. Read-only + guarded so it can never
  // break auth. Dashboard users get the full L&D section regardless, so we only
  // need this for the non-dashboard case, but computing it always is harmless.
  try {
    const reports = await db
      .select({ id: barbers.id })
      .from(barbers)
      .where(and(eq(barbers.active, true), eq(barbers.managerUserId, row.id)))
      .limit(1)
    base.managesTeam = reports.length > 0
  } catch {
    base.managesTeam = false
  }

  return base
}

/** Require a signed-in user (any). Redirects to /sign-in otherwise. */
export async function requireUser(): Promise<AccessUser> {
  const user = await getAccessUser()
  if (!user) redirect("/sign-in")
  return user
}

/** Require dashboard-viewing access. Redirects unauthorised users to /no-access. */
export async function requireDashboard(): Promise<AccessUser> {
  const user = await requireUser()
  if (!user.canViewDashboard) redirect("/no-access")
  return user
}

/** Require the ability to enter weekly data (barbers + any dashboard user). */
export async function requireDataEntry(): Promise<AccessUser> {
  const user = await requireUser()
  if (!user.isBarber && !user.canViewDashboard) redirect("/no-access")
  return user
}

// --- Site-scoped access (weekly confirmation / subletting for one site) -----
//
// A manager who does NOT have full dashboard access still needs to confirm
// their own site each week and record its subletting. We grant them the
// MINIMUM: access to the single site they run — never the group dashboard or
// any other site's data.
//
// A user "manages" a site if they have dashboard access (all sites), OR they
// are rostered as a barber at that site, OR they are NAMED as that site's
// manager (sites.manager_name — handles "Cosmin / Mario" pairings).

/** Site ids a non-dashboard user may manage (own workplace + named manager). */
export async function getManagedSiteIds(user: AccessUser): Promise<number[]> {
  const ids = new Set<number>()

  // Working at a site does not make someone its manager: only a barber row
  // with a Manager role counts (plain barbers must not get the site check).
  const myBarbers = await db
    .select({ siteId: barbers.siteId, role: barbers.role })
    .from(barbers)
    .where(and(eq(barbers.userId, user.id), eq(barbers.active, true)))
  for (const b of myBarbers) if (isManagerRole(b.role)) ids.add(b.siteId)

  for (const id of await getNamedManagerSiteIds(user)) ids.add(id)
  return Array.from(ids)
}

/** Site ids where this user is named in sites.manager_name. */
async function getNamedManagerSiteIds(user: AccessUser): Promise<number[]> {
  const ids = new Set<number>()
  const allSites = await db
    .select({ id: sites.id, managerName: sites.managerName })
    .from(sites)
  const full = user.name.toLowerCase().trim()
  const first = full.split(/\s+/)[0] ?? full
  for (const s of allSites) {
    const mn = (s.managerName ?? "").toLowerCase()
    if (!mn) continue
    const tokens = mn
      .split(/[/,&]|\band\b/)
      .map((t) => t.trim())
      .filter(Boolean)
    if (tokens.some((t) => full.includes(t) || (first && t.includes(first))))
      ids.add(s.id)
  }
  return Array.from(ids)
}

/** Can this user view/act on a single site (without needing the dashboard)? */
export async function canManageSite(
  user: AccessUser,
  siteId: number,
): Promise<boolean> {
  if (user.canViewDashboard) return true
  if (!siteId) return false
  const ids = user.managedSiteIds ?? (await getManagedSiteIds(user))
  return canOpenSite({ ...user, siteManagerSiteIds: ids }, siteId)
}

/** Require access to a single site. Redirects unauthorised users to /no-access. */
export async function requireSiteAccess(siteId: number): Promise<AccessUser> {
  const user = await requireUser()
  if (!(await canManageSite(user, siteId))) redirect("/no-access")
  return user
}

/**
 * For a non-dashboard site manager, the path to their own site page (they run
 * the site but shouldn't see the group dashboard or the all-sites lists).
 * Returns null for dashboard users and plain barbers with no managed site.
 */
export function managerSiteLanding(user: AccessUser): string | null {
  if (user.canViewDashboard) return null
  const ids = user.managedSiteIds ?? []
  return ids.length > 0 ? `/my-site/${ids[0]}` : null
}

/**
 * The page a user should land on after sign-in (used by /start). Everyone keeps
 * full access to whatever their role allows — this only chooses the first screen
 * they see, tailored to what they mainly do:
 *  - Non-dashboard site managers → their scoped /my-site page.
 *  - Owners who also run a branch (e.g. the COO) → that site's dashboard page.
 *  - A single-focus functional lead → their area (Training / HR / Marketing).
 *  - Everyone else with the dashboard → the Group Overview.
 *  - Plain barbers / data-entry users → My Work.
 */
export function defaultLandingFor(user: AccessUser): string {
  // Non-dashboard site managers get the scoped experience.
  const scoped = managerSiteLanding(user)
  if (scoped) return scoped

  if (!user.canViewDashboard) return "/my-work"

  // Leadership always lands on the Group overview, never a single site page.
  // A lead focused on exactly one functional area lands there.
  const onlyTraining = user.isTrainingLead && !user.isHrLead && !user.isSocialMedia
  const onlyHr = user.isHrLead && !user.isTrainingLead && !user.isSocialMedia
  const onlySocial = user.isSocialMedia && !user.isTrainingLead && !user.isHrLead
  if (onlyTraining) return "/functions/Training"
  if (onlyHr) return "/functions/HR"
  if (onlySocial) return "/functions/Marketing"

  // Owners (Martin / Cosmin) keep the full group-wide overview as home.
  if (user.isOwner) return "/"

  // Every other dashboard leader lands on their focused "My Work" board — only
  // what they own and can action — instead of the heavy group overview that was
  // overwhelming them. The full dashboard stays one tap away in the nav.
  return "/my-work"
}

/** Only company-domain dashboard users may administer people/capabilities. */
export async function requireAdmin(): Promise<AccessUser> {
  const user = await requireUser()
  if (!user.isCompany || !user.canViewDashboard) redirect("/no-access")
  return user
}

/** A signed-in user who may manage the Team Area (HR roster + linking).
 *  Company dashboard users; owners implicitly included. */
export async function requireTeamAdmin(): Promise<AccessUser> {
  const user = await requireUser()
  if (!user.isCompany || !user.canViewDashboard) redirect("/no-access")
  return user
}

/** Owners only (Martin & Cosmin). Gates the secure Split area. */
export async function requireOwner(): Promise<AccessUser> {
  const user = await requireUser()
  if (!user.isOwner) redirect("/no-access")
  return user
}

/** HR = the owners plus the HR lead (Luke). Sets pay rates and minimum wage. */
export function canManagePay(user: AccessUser): boolean {
  return canUsePayAdmin(user)
}

export async function requirePayAdmin(): Promise<AccessUser> {
  const user = await requireUser()
  if (!canManagePay(user)) redirect("/no-access")
  return user
}

/** Parse the comma-separated lead_areas column into a clean string array. */
export function parseLeadAreas(value: string | null | undefined): string[] {
  if (!value) return []
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Serialise an array of area keys back into the stored comma-separated form. */
export function serializeLeadAreas(areas: string[]): string {
  return Array.from(new Set(areas.map((s) => s.trim()).filter(Boolean))).join(",")
}

/** Map a functional area key -> the legacy capability flag (where one exists).
 *  Retained as a fallback so pre-existing leads keep access before migration. */
export function areaLeadFlag(
  areaKey: string,
): keyof Pick<Capabilities, "isHrLead" | "isSocialMedia" | "isTrainingLead"> | null {
  switch (areaKey) {
    case "HR":
      return "isHrLead"
    case "Marketing":
      return "isSocialMedia"
    case "Training":
      return "isTrainingLead"
    default:
      return null
  }
}

/** Can this user input data / manage the RAID log for the given area?
 *  Owners manage all areas; otherwise the user must lead that area (via
 *  leadAreas, with the legacy capability flag as a fallback). */
export function canInputArea(user: AccessUser, areaKey: string): boolean {
  if (user.isOwner) return true
  if (user.leadAreas.includes(areaKey)) return true
  const flag = areaLeadFlag(areaKey)
  return flag ? Boolean(user[flag]) : false
}

/** Require input rights for a functional area. Redirects otherwise. */
export async function requireAreaLead(areaKey: string): Promise<AccessUser> {
  const user = await requireUser()
  if (!canInputArea(user, areaKey)) redirect("/no-access")
  return user
}

// --- L&D access ------------------------------------------------------------

/** Who can manage the course catalogue, role gates/prereqs and edit ANY plan.
 *  Owners, dashboard admins, and the Training area lead. */
export function canManageLearning(user: AccessUser): boolean {
  if (user.isOwner) return true
  if (user.isTrainingLead) return true
  if (user.leadAreas.includes("Training")) return true
  // Company dashboard users administer L&D alongside the training lead.
  return user.isCompany && user.canViewDashboard
}

/** Require L&D-management rights. Redirects otherwise. */
export async function requireLearningManager(): Promise<AccessUser> {
  const user = await requireUser()
  if (!canManageLearning(user)) redirect("/no-access")
  return user
}

/** Can this user rate PBC / hold the monthly 1-2-1 for a given barber?
 *  L&D managers can rate anyone; a barber's assigned manager can rate them. */
export function canRatePbc(user: AccessUser, barberManagerUserId: string | null | undefined): boolean {
  if (canManageLearning(user)) return true
  return Boolean(barberManagerUserId && barberManagerUserId === user.id)
}

/** Alias — the same rule gates running a 1-2-1 as rating PBC. */
export const canHoldOneToOne = canRatePbc

/** List every user with capability flags, for the admin People page. */
export async function getAllUsers(): Promise<AccessUser[]> {
  const rows = await db.select().from(userTable).orderBy(userTable.email)
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    isCompany: isCompanyEmail(row.email),
    isOwner: isOwnerEmail(row.email),
    leadAreas: parseLeadAreas(row.leadAreas),
    canViewDashboard: row.canViewDashboard,
    // Keep the admin People view consistent with runtime: the CEO is never a
    // submitting barber (see getAccessUser).
    isBarber: isCeoEmail(row.email) ? false : row.isBarber,
  isTrainingLead: row.isTrainingLead,
  isHrLead: row.isHrLead,
  isSocialMedia: row.isSocialMedia,
  suspended: !!row.suspendedAt,
  }))
  }
