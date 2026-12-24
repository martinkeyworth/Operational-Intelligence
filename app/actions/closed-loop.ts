"use server"

import { db } from "@/lib/db"
import { actions, user } from "@/lib/db/schema"
import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { audit } from "@/lib/hr-audit"
import {
  canWorkAction,
  cleanReference,
  sourceNoteFor,
  statusAfterChecklist,
  toggleChecklist,
  validateExternalInstruction,
  type ChecklistItem,
} from "@/lib/closed-loop-shared"

import { londonToday } from "@/lib/dates-shared"

export type ClosedLoopResult = { ok: boolean; error?: string; message?: string }

function revalidate() {
  revalidatePath("/governance")
  revalidatePath("/my-work")
  // Every to-do view (My actions, header count) reads action status.
  revalidatePath("/", "layout")
}

/**
 * Log an instruction given outside the app (email, call, meeting) as an
 * owned, dated, closable action. Leadership and HR only.
 */
export async function logExternalInstruction(_prev: ClosedLoopResult, formData: FormData): Promise<ClosedLoopResult> {
  const me = await requireUser()
  if (!me.canViewDashboard && !isHrUser(me)) return { ok: false, error: "Only leadership or HR can log an instruction." }

  const users = await db.select({ id: user.id, name: user.name }).from(user)
  const known = new Set(users.map((u) => u.id))
  const raw: Record<string, unknown> = Object.fromEntries(
    ["title", "description", "ownerUserId", "dueDate", "functionArea", "source", "fromName", "receivedOn", "checklist"].map((k) => [
      k,
      formData.get(k),
    ]),
  )
  raw.coOwnerUserIds = formData.getAll("coOwnerUserIds")
  const v = validateExternalInstruction(raw, known, londonToday())
  if (!v.ok) return { ok: false, error: v.error }
  const i = v.value
  const ownerName = users.find((u) => u.id === i.ownerUserId)?.name ?? "Unassigned"

  const [row] = await db
    .insert(actions)
    .values({
      title: i.title,
      description: i.description,
      functionArea: i.functionArea,
      entryType: "Action",
      owner: ownerName,
      ownerUserId: i.ownerUserId,
      coOwnerUserIds: i.coOwnerUserIds,
      createdByUserId: me.id,
      priority: "High",
      status: "Open",
      rag: "amber",
      dueDate: i.dueDate,
      checklist: i.checklist,
      sourceNote: sourceNoteFor(i),
    })
    .returning({ id: actions.id })

  await audit({
    barberId: null,
    entity: "action",
    entityId: row.id,
    action: "logged-external-instruction",
    summary: `Logged instruction as action: ${i.title}`,
    detail: { owner: i.ownerUserId, coOwners: i.coOwnerUserIds, dueDate: i.dueDate, source: i.source, from: i.fromName },
    actor: { id: me.id, name: me.name || me.email },
  })
  revalidate()
  return { ok: true, message: "Action created." }
}

async function loadWorkable(id: number) {
  const me = await requireUser()
  const [a] = await db
    .select({
      id: actions.id,
      title: actions.title,
      status: actions.status,
      ownerUserId: actions.ownerUserId,
      coOwnerUserIds: actions.coOwnerUserIds,
      checklist: actions.checklist,
      externalReference: actions.externalReference,
    })
    .from(actions)
    .where(eq(actions.id, id))
  if (!a) return { me, a: null, error: "Action not found." }
  if (!canWorkAction(me, { ownerUserId: a.ownerUserId, coOwnerUserIds: a.coOwnerUserIds ?? [] }))
    return { me, a: null, error: "You can't change this action." }
  return { me, a, error: null }
}

/** Record (or clear) an external reference, e.g. a police / Action Fraud number. */
export async function setActionReference(_prev: ClosedLoopResult, formData: FormData): Promise<ClosedLoopResult> {
  const id = Number(formData.get("id"))
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Missing action." }
  const { me, a, error } = await loadWorkable(id)
  if (!a) return { ok: false, error: error ?? "Not allowed." }
  const ref = cleanReference(String(formData.get("reference") ?? ""))
  if (!ref.ok) return { ok: false, error: ref.error }
  await db.update(actions).set({ externalReference: ref.value }).where(eq(actions.id, id))
  await audit({
    barberId: null,
    entity: "action",
    entityId: id,
    action: "reference-set",
    summary: ref.value ? `Reference recorded on "${a.title}"` : `Reference cleared on "${a.title}"`,
    detail: { before: a.externalReference, after: ref.value },
    actor: { id: me.id, name: me.name || me.email },
  })
  revalidate()
  return { ok: true, message: ref.value ? "Reference saved." : "Reference cleared." }
}

/** Tick or untick a checklist item on an action. */
export async function setActionChecklistItem(formData: FormData): Promise<void> {
  const id = Number(formData.get("id"))
  const index = Number(formData.get("index"))
  const done = String(formData.get("done")) === "true"
  if (!Number.isInteger(id) || id <= 0) return
  const { me, a } = await loadWorkable(id)
  if (!a) return
  const items = (a.checklist ?? []) as ChecklistItem[]
  const next = toggleChecklist(items, index, done, me.name || me.email, new Date().toISOString())
  if (next === items) return
  const nextStatus = statusAfterChecklist(next, a.status)
  await db
    .update(actions)
    .set({ checklist: next, updatedAt: new Date(), ...(nextStatus ? { status: nextStatus } : {}) })
    .where(eq(actions.id, id))
  const actor = { id: me.id, name: me.name || me.email }
  await audit({
    barberId: null,
    entity: "action",
    entityId: id,
    action: done ? "checklist-done" : "checklist-undone",
    summary: `${done ? "Ticked" : "Unticked"} "${items[index]?.label}" on "${a.title}"`,
    actor,
  })
  if (nextStatus) {
    await audit({
      barberId: null,
      entity: "action",
      entityId: id,
      action: nextStatus === "Closed" ? "completed" : "reopened",
      summary:
        nextStatus === "Closed"
          ? `Completed "${a.title}" (all checklist items done)`
          : `Reopened "${a.title}" (checklist item unticked)`,
      detail: { before: a.status, after: nextStatus },
      actor,
    })
  }
  revalidate()
}
