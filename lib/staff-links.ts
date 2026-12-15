import "server-only"
import { asc } from "drizzle-orm"
import { db } from "@/lib/db"
import { staffLinks } from "@/lib/db/schema"
import {
  canSeeStaffLink,
  isStaffLinkLevel,
  type StaffLink,
  type StaffLinkViewer,
} from "@/lib/staff-links-shared"

async function loadAll(): Promise<StaffLink[]> {
  const rows = await db
    .select()
    .from(staffLinks)
    .orderBy(asc(staffLinks.sortOrder), asc(staffLinks.id))
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    url: r.url,
    description: r.description,
    sortOrder: r.sortOrder,
    enabled: r.enabled,
    minLevel: isStaffLinkLevel(r.minLevel) ? r.minLevel : "admin",
  }))
}

/** Every link, for the admin editor only (caller must be an admin). */
export async function getAllStaffLinks(): Promise<StaffLink[]> {
  return loadAll()
}

/** Enabled links the viewer may see. Filtering happens on the server so
 *  higher-level links never reach the client, search or any API. */
export async function getStaffLinksForUser(user: StaffLinkViewer): Promise<StaffLink[]> {
  const rows = await loadAll().catch(() => [])
  return rows.filter((l) => canSeeStaffLink(user, l))
}
