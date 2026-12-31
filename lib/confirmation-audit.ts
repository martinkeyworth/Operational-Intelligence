import "server-only"
import { and, desc, eq, gte, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { emailLog, hrAuditLog } from "@/lib/db/schema"
import { audit } from "@/lib/hr-audit"
import { buildConfirmationAudit, type ConfirmationAuditInput, type SentEmail } from "@/lib/confirmation-audit-shared"

/** Emails logged for this week since `since` — the ones a confirmation's trigger sent. */
export async function emailsSentSince(since: Date, weekEnding: string): Promise<SentEmail[]> {
  return db
    .select({ kind: emailLog.kind, recipient: emailLog.recipient, status: emailLog.status })
    .from(emailLog)
    .where(and(gte(emailLog.createdAt, since), eq(emailLog.weekEnding, weekEnding)))
}

export async function recordConfirmationAudit(input: ConfirmationAuditInput): Promise<void> {
  const rec = buildConfirmationAudit(input)
  await audit({
    barberId: null,
    entity: rec.entity,
    entityId: rec.entityId,
    action: rec.action,
    summary: rec.summary,
    detail: rec.detail,
    actor: { id: input.confirmer.id, name: input.confirmer.name },
  })
}

export type ConfirmationAuditRow = {
  id: number
  summary: string
  createdAt: string
  detail: Record<string, unknown> | null
  /** "confirmation" (standard) or "confirmation-override" (COO override / its clearance). */
  entity: string
  action: string
}

export async function getConfirmationAudit(limit = 100): Promise<ConfirmationAuditRow[]> {
  const rows = await db
    .select()
    .from(hrAuditLog)
    .where(inArray(hrAuditLog.entity, ["confirmation", "confirmation-override"]))
    .orderBy(desc(hrAuditLog.createdAt))
    .limit(limit)
  return rows.map((r) => ({
    id: r.id,
    summary: r.summary,
    createdAt: r.createdAt.toISOString(),
    detail: r.detail ?? null,
    entity: r.entity,
    action: r.action,
  }))
}
