"use server"

import { revalidatePath } from "next/cache"
import { and, eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { governanceMeetings, siteStandardsChecks } from "@/lib/db/schema"
import { canManageSite, getAccessUser } from "@/lib/access"
import { failedCount, isForumKey, STANDARDS_ITEMS, validateStandards, type StandardsAnswers } from "@/lib/governance-shared"
import { logGovernanceEvent } from "@/lib/raid-enforcement"

type Result = { ok: boolean; error?: string }
const ISO = /^\d{4}-\d{2}-\d{2}$/
const clip = (v: FormDataEntryValue | null, max: number) => {
  const s = typeof v === "string" ? v.trim() : ""
  return s ? s.slice(0, max) : null
}

async function leader() {
  const user = await getAccessUser()
  if (!user || !user.canViewDashboard) return null
  return user
}

/** Record a forum that was held, with its evidence. */
export async function recordMeeting(_prev: Result | null, fd: FormData): Promise<Result> {
  const user = await leader()
  if (!user) return { ok: false, error: "Only leadership can record governance meetings." }
  const forum = fd.get("forum")
  const heldOn = String(fd.get("heldOn") ?? "")
  if (!isForumKey(forum) || forum === "daily-exception") return { ok: false, error: "Choose a forum." }
  if (!ISO.test(heldOn)) return { ok: false, error: "Enter the date it was held." }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date())
  if (heldOn > today) return { ok: false, error: "A meeting can't be recorded as held in the future." }
  const values = {
    forum,
    heldOn,
    agenda: clip(fd.get("agenda"), 4000),
    attendees: clip(fd.get("attendees"), 1000),
    minutes: clip(fd.get("minutes"), 20000),
    actionsOut: clip(fd.get("actionsOut"), 4000),
    completed: fd.get("completed") === "on",
    recordedByUserId: user.id,
    recordedByName: user.name,
  }
  if (values.completed && (!values.attendees || !values.minutes))
    return { ok: false, error: "Attendance and minutes are needed before marking it complete." }
  const [row] = await db.insert(governanceMeetings).values(values).returning({ id: governanceMeetings.id })
  await logGovernanceEvent({
    entity: "meeting",
    entityId: row.id,
    action: "recorded",
    summary: `${forum} held ${heldOn} recorded${values.completed ? " (complete)" : ""}`,
    actor: { id: user.id, name: user.name },
  })
  revalidatePath("/governance")
  return { ok: true }
}

/** Add the outcome note to a meeting (incl. a daily exception check) and close it. */
export async function completeMeeting(_prev: Result | null, fd: FormData): Promise<Result> {
  const user = await leader()
  if (!user) return { ok: false, error: "Only leadership can complete governance meetings." }
  const id = Number(fd.get("id"))
  const note = clip(fd.get("note"), 4000)
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Unknown meeting." }
  if (!note) return { ok: false, error: "Say what was done (actions out)." }
  const [m] = await db.select().from(governanceMeetings).where(eq(governanceMeetings.id, id))
  if (!m) return { ok: false, error: "Unknown meeting." }
  if (m.completed) return { ok: false, error: "Already complete." }
  const stamp = `${note}\n— ${user.name}, ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`
  await db
    .update(governanceMeetings)
    .set({
      actionsOut: m.actionsOut ? `${m.actionsOut}\n\n${stamp}` : stamp,
      attendees: m.attendees && m.attendees !== "System" ? m.attendees : `System; reviewed by ${user.name}`,
      completed: true,
      updatedAt: new Date(),
    })
    .where(and(eq(governanceMeetings.id, id), eq(governanceMeetings.completed, false)))
  await logGovernanceEvent({
    entity: "meeting",
    entityId: id,
    action: "completed",
    summary: `${m.forum} ${m.heldOn} completed: ${note.slice(0, 200)}`,
    actor: { id: user.id, name: user.name },
  })
  revalidatePath("/governance")
  return { ok: true }
}

/** Site manager submits the weekly standards checklist for their site. */
export async function submitStandardsCheck(_prev: Result | null, fd: FormData): Promise<Result> {
  const user = await getAccessUser()
  if (!user) return { ok: false, error: "Sign in again." }
  const siteId = Number(fd.get("siteId"))
  const weekEnding = String(fd.get("weekEnding") ?? "")
  if (!Number.isInteger(siteId) || siteId <= 0 || !ISO.test(weekEnding)) return { ok: false, error: "Unknown site or week." }
  if (!(await canManageSite(user, siteId))) return { ok: false, error: "You can only check sites you manage." }

  const items: StandardsAnswers = {}
  for (const it of STANDARDS_ITEMS) {
    const v = fd.get(`item:${it.key}`)
    if (v !== "ok" && v !== "fail") continue
    items[it.key] = { ok: v === "ok", note: clip(fd.get(`note:${it.key}`), 500) ?? undefined }
  }
  const err = validateStandards(items)
  if (err) return { ok: false, error: err }
  const failed = failedCount(items)

  const [existing] = await db
    .select({ id: siteStandardsChecks.id })
    .from(siteStandardsChecks)
    .where(and(eq(siteStandardsChecks.siteId, siteId), eq(siteStandardsChecks.weekEnding, weekEnding)))
  // Once submitted the week's record stands; corrections go in as a RAID
  // action so the original answers stay auditable.
  if (existing) return { ok: false, error: "This week's check is already submitted." }

  const [row] = await db
    .insert(siteStandardsChecks)
    .values({ siteId, weekEnding, items, failedCount: failed, submittedByUserId: user.id, submittedByName: user.name })
    .returning({ id: siteStandardsChecks.id })
  await logGovernanceEvent({
    entity: "site_check",
    entityId: row.id,
    action: "submitted",
    summary: `Standards check site ${siteId} w/e ${weekEnding}: ${failed} failed of ${STANDARDS_ITEMS.length}`,
    actor: { id: user.id, name: user.name },
  })
  revalidatePath(`/my-site/${siteId}`)
  revalidatePath("/governance")
  return { ok: true }
}
