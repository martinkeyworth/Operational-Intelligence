"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { staffLinks } from "@/lib/db/schema"
import { requireAdmin } from "@/lib/access"
import { isStaffLinkLevel, normaliseStaffLinkUrl } from "@/lib/staff-links-shared"

export type StaffLinkResult = { ok: true } | { ok: false; error: string }

type Parsed =
  | { ok: true; value: { label: string; url: string; description: string | null; sortOrder: number; enabled: boolean; minLevel: string } }
  | { ok: false; error: string }

function parse(fd: FormData): Parsed {
  const label = String(fd.get("label") ?? "").trim()
  if (!label || label.length > 60) return { ok: false, error: "Give the link a label (up to 60 characters)." }
  const url = normaliseStaffLinkUrl(String(fd.get("url") ?? ""))
  if (!url) return { ok: false, error: "Enter a full web address starting with https://" }
  const description = String(fd.get("description") ?? "").trim().slice(0, 140) || null
  const sortOrder = Number(fd.get("sortOrder") ?? 0)
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 999) {
    return { ok: false, error: "Order must be a whole number from 0 to 999." }
  }
  const minLevel = String(fd.get("minLevel") ?? "")
  if (!isStaffLinkLevel(minLevel)) return { ok: false, error: "Choose who can see this link." }
  const enabled = fd.get("enabled") === "on" || fd.get("enabled") === "true"
  return { ok: true, value: { label, url, description, sortOrder, enabled, minLevel } }
}

function refresh() {
  revalidatePath("/admin/staff-links")
  revalidatePath("/start")
}

export async function createStaffLink(fd: FormData): Promise<StaffLinkResult> {
  const user = await requireAdmin()
  const parsed = parse(fd)
  if (!parsed.ok) return parsed
  await db.insert(staffLinks).values({ ...parsed.value, updatedByName: user.name })
  refresh()
  return { ok: true }
}

export async function updateStaffLink(fd: FormData): Promise<StaffLinkResult> {
  const user = await requireAdmin()
  const id = Number(fd.get("id"))
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Unknown link." }
  const parsed = parse(fd)
  if (!parsed.ok) return parsed
  const updated = await db
    .update(staffLinks)
    .set({ ...parsed.value, updatedByName: user.name, updatedAt: new Date() })
    .where(eq(staffLinks.id, id))
    .returning({ id: staffLinks.id })
  if (updated.length === 0) return { ok: false, error: "That link no longer exists." }
  refresh()
  return { ok: true }
}

export async function deleteStaffLink(id: number): Promise<StaffLinkResult> {
  await requireAdmin()
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Unknown link." }
  await db.delete(staffLinks).where(eq(staffLinks.id, id))
  refresh()
  return { ok: true }
}
