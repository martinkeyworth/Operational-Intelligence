import "server-only"
import { and, desc, eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { hrAuditLog } from "@/lib/db/schema"

/** Pay and HR records are kept for six years (HMRC / minimum-wage records). */
export const HR_RETENTION_YEARS = 6

export type AuditEntry = {
  id: number
  entity: string
  action: string
  summary: string
  actorName: string
  createdAt: string
}

/**
 * Append a line to the HR change history. Never throws: a failed audit write
 * is logged but must not undo the change the person just made.
 */
export async function audit(entry: {
  barberId: number | null
  entity: string
  entityId?: string | number | null
  action: string
  summary: string
  detail?: Record<string, unknown>
  actor: { id: string | null; name: string }
}): Promise<void> {
  try {
    await db.insert(hrAuditLog).values({
      barberId: entry.barberId,
      entity: entry.entity,
      entityId: entry.entityId == null ? null : String(entry.entityId),
      action: entry.action,
      summary: entry.summary,
      detail: entry.detail ?? null,
      actorUserId: entry.actor.id,
      actorName: entry.actor.name,
    })
  } catch (e) {
    console.error("[hr-audit] failed to record", entry.entity, entry.action, e)
  }
}

export const SYSTEM_ACTOR = { id: null, name: "System" }

export async function getAuditTrail(barberId: number, limit = 200): Promise<AuditEntry[]> {
  const rows = await db
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.barberId, barberId))
    .orderBy(desc(hrAuditLog.createdAt))
    .limit(limit)
  return rows.map((r) => ({
    id: r.id,
    entity: r.entity,
    action: r.action,
    summary: r.summary,
    actorName: r.actorName,
    createdAt: r.createdAt.toISOString(),
  }))
}

export async function getAuditForEntity(entity: string, entityId: string): Promise<AuditEntry[]> {
  const rows = await db
    .select()
    .from(hrAuditLog)
    .where(and(eq(hrAuditLog.entity, entity), eq(hrAuditLog.entityId, entityId)))
    .orderBy(desc(hrAuditLog.createdAt))
  return rows.map((r) => ({
    id: r.id,
    entity: r.entity,
    action: r.action,
    summary: r.summary,
    actorName: r.actorName,
    createdAt: r.createdAt.toISOString(),
  }))
}
