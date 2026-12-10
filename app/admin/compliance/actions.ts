"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { barbers, hrComplianceIssues } from "@/lib/db/schema"
import { requirePayAdmin } from "@/lib/access"
import { runComplianceChecks } from "@/lib/compliance"
import { audit } from "@/lib/hr-audit"
import { isIsoDate, weekEndingFor } from "@/lib/rota-shared"

type Result = { ok: true; message?: string } | { ok: false; error: string }

function str(fd: FormData, key: string): string {
  const v = fd.get(key)
  return typeof v === "string" ? v.trim() : ""
}

function refresh(barberId?: number) {
  revalidatePath("/admin/compliance")
  if (barberId) revalidatePath(`/admin/compliance/${barberId}`)
}

/** HR closes an issue. A note is always required — this is the human review. */
export async function closeIssue(formData: FormData): Promise<Result> {
  const hr = await requirePayAdmin()
  const id = Number(str(formData, "issueId"))
  const outcome = str(formData, "outcome")
  const note = str(formData, "note")
  if (outcome !== "resolved" && outcome !== "dismissed") return { ok: false, error: "Choose resolved or dismissed." }
  if (note.length < 5) return { ok: false, error: "Write what you checked and what was done." }
  if (note.length > 1000) return { ok: false, error: "Keep the note under 1000 characters." }
  const [issue] = Number.isInteger(id)
    ? await db.select().from(hrComplianceIssues).where(eq(hrComplianceIssues.id, id))
    : []
  if (!issue) return { ok: false, error: "Unknown issue." }
  if (issue.status !== "open") return { ok: false, error: "This issue is already closed." }
  await db
    .update(hrComplianceIssues)
    .set({ status: outcome, resolutionNote: note, resolvedByName: hr.name, resolvedAt: new Date(), updatedAt: new Date() })
    .where(eq(hrComplianceIssues.id, id))
  await audit({
    barberId: issue.barberId,
    entity: "compliance_issue",
    entityId: id,
    action: outcome,
    summary: `${outcome === "resolved" ? "Resolved" : "Dismissed"}: ${issue.title}`,
    detail: { note },
    actor: { id: hr.id, name: hr.name },
  })
  refresh(issue.barberId)
  return { ok: true }
}

/** HR reopens a closed issue, with a reason. */
export async function reopenIssue(formData: FormData): Promise<Result> {
  const hr = await requirePayAdmin()
  const id = Number(str(formData, "issueId"))
  const reason = str(formData, "reason")
  if (reason.length < 5) return { ok: false, error: "Say why it's being reopened." }
  const [issue] = Number.isInteger(id)
    ? await db.select().from(hrComplianceIssues).where(eq(hrComplianceIssues.id, id))
    : []
  if (!issue) return { ok: false, error: "Unknown issue." }
  if (issue.status === "open") return { ok: false, error: "This issue is already open." }
  await db
    .update(hrComplianceIssues)
    .set({ status: "open", resolutionNote: null, resolvedByName: null, resolvedAt: null, escalatedAt: null, updatedAt: new Date() })
    .where(eq(hrComplianceIssues.id, id))
  await audit({
    barberId: issue.barberId,
    entity: "compliance_issue",
    entityId: id,
    action: "reopened",
    summary: `Reopened: ${issue.title}`,
    detail: { reason },
    actor: { id: hr.id, name: hr.name },
  })
  refresh(issue.barberId)
  return { ok: true }
}

/** HR raises an issue by hand (e.g. something reported verbally). */
export async function raiseIssue(formData: FormData): Promise<Result> {
  const hr = await requirePayAdmin()
  const barberId = Number(str(formData, "barberId"))
  const title = str(formData, "title")
  const detail = str(formData, "detail")
  const severity = str(formData, "severity")
  const weekEnding = str(formData, "weekEnding")
  const [b] = Number.isInteger(barberId)
    ? await db.select({ id: barbers.id }).from(barbers).where(eq(barbers.id, barberId))
    : []
  if (!b) return { ok: false, error: "Choose who it's about." }
  if (title.length < 5 || title.length > 160) return { ok: false, error: "Give the issue a short title (5–160 characters)." }
  if (detail.length > 2000) return { ok: false, error: "Keep the detail under 2000 characters." }
  if (!["high", "medium", "low"].includes(severity)) return { ok: false, error: "Choose a severity." }
  if (weekEnding && (!isIsoDate(weekEnding) || weekEndingFor(weekEnding) !== weekEnding))
    return { ok: false, error: "The week must end on a Saturday." }
  const [row] = await db
    .insert(hrComplianceIssues)
    .values({
      dedupeKey: `manual:${barberId}:${Date.now()}`,
      barberId,
      weekEnding: weekEnding || null,
      kind: "manual",
      severity,
      title,
      detail: detail || null,
    })
    .returning({ id: hrComplianceIssues.id })
  await audit({
    barberId,
    entity: "compliance_issue",
    entityId: row.id,
    action: "raised",
    summary: `Raised by HR: ${title}`,
    detail: { severity, detail },
    actor: { id: hr.id, name: hr.name },
  })
  refresh(barberId)
  return { ok: true }
}

/** HR runs the automated checks now instead of waiting for 09:00. */
export async function runChecksNow(): Promise<Result> {
  await requirePayAdmin()
  const r = await runComplianceChecks()
  refresh()
  return { ok: true, message: `${r.raised} new, ${r.cleared} cleared, ${r.open} open.` }
}
