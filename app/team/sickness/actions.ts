"use server"

import { and, eq, gte, lte } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { apprenticeWeeklyHours, leaveRequests, sicknessAbsences, sspRates } from "@/lib/db/schema"
import { canManagePay, requireUser } from "@/lib/access"
import type { AccessUser } from "@/lib/access-types"
import { canManageRotaFor } from "@/lib/rota"
import { addDaysIso, isIsoDate, weekEndingFor } from "@/lib/rota-shared"
import { calculateWageRecord } from "@/lib/wages"
import { audit } from "@/lib/hr-audit"
import { leaveYearForDate } from "@/lib/team"
import { daysApart, isEvidence } from "@/lib/ssp-shared"

type Result = { ok: true; message?: string } | { ok: false; error: string }

async function canManageSicknessFor(user: AccessUser, barberId: number): Promise<boolean> {
  return canManagePay(user) || (await canManageRotaFor(user, barberId))
}

const actorOf = (user: AccessUser) => ({ id: user.id, name: user.name ?? user.email })

/** Re-price every confirmed hours week the absence touches. */
async function repriceWeeks(barberId: number, start: string, end: string): Promise<number> {
  const rows = await db
    .select({ id: apprenticeWeeklyHours.id })
    .from(apprenticeWeeklyHours)
    .where(
      and(
        eq(apprenticeWeeklyHours.barberId, barberId),
        gte(apprenticeWeeklyHours.weekEnding, weekEndingFor(start)),
        // Later weeks in the same linked period can change too (waiting days / maximum).
        lte(apprenticeWeeklyHours.weekEnding, addDaysIso(weekEndingFor(end), 7 * 30)),
      ),
    )
  for (const r of rows) await calculateWageRecord(r.id)
  return rows.length
}

function readEvidence(formData: FormData) {
  const evidence = String(formData.get("evidence") ?? "none")
  const fitNoteFrom = String(formData.get("fitNoteFrom") ?? "") || null
  const fitNoteTo = String(formData.get("fitNoteTo") ?? "") || null
  if (!isEvidence(evidence)) return { error: "Choose how the absence is evidenced." } as const
  if (evidence === "fit-note") {
    if (!fitNoteFrom || !isIsoDate(fitNoteFrom)) return { error: "Enter the fit note start date." } as const
    if (fitNoteTo && (!isIsoDate(fitNoteTo) || fitNoteTo < fitNoteFrom))
      return { error: "The fit note end date must be on or after its start." } as const
  }
  return {
    evidence,
    fitNoteFrom: evidence === "fit-note" ? fitNoteFrom : null,
    fitNoteTo: evidence === "fit-note" ? fitNoteTo : null,
  } as const
}

/** Manager or HR records an apprentice's sickness; recording it also confirms it. */
export async function recordApprenticeSickness(_: Result | null, formData: FormData): Promise<Result> {
  const user = await requireUser()
  const barberId = Number(formData.get("barberId"))
  const start = String(formData.get("startDate") ?? "")
  const end = String(formData.get("endDate") ?? "") || start
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 500) || null
  if (!Number.isInteger(barberId) || !(await canManageSicknessFor(user, barberId)))
    return { ok: false, error: "You can't record sickness for this person." }
  if (!isIsoDate(start) || !isIsoDate(end) || end < start)
    return { ok: false, error: "Enter a valid first and last sick day." }
  if (daysApart(start, end) > 366) return { ok: false, error: "That absence is longer than a year — check the dates." }
  const ev = readEvidence(formData)
  if ("error" in ev) return { ok: false, error: ev.error as string }

  const overlap = await db
    .select({ id: leaveRequests.id })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.barberId, barberId),
        eq(leaveRequests.kind, "sickness"),
        lte(leaveRequests.startDate, end),
        gte(leaveRequests.endDate, start),
      ),
    )
  if (overlap.length) return { ok: false, error: "Sickness is already recorded for some of these days. Confirm that absence instead." }

  const [leave] = await db
    .insert(leaveRequests)
    .values({
      barberId,
      kind: "sickness",
      startDate: start,
      endDate: end,
      days: daysApart(start, end) + 1,
      status: "Recorded",
      reason,
      leaveYear: leaveYearForDate(start),
      requestedByUserId: user.id,
    })
    .returning({ id: leaveRequests.id })
  const now = new Date()
  await db.insert(sicknessAbsences).values({
    leaveRequestId: leave.id,
    barberId,
    ...ev,
    confirmedAt: now,
    confirmedByUserId: user.id,
    confirmedByName: actorOf(user).name,
  })
  await audit({
    barberId,
    entity: "sickness",
    entityId: leave.id,
    action: "recorded",
    summary: `Sickness recorded and confirmed ${start} to ${end} (${ev.evidence})`,
    detail: { start, end, ...ev, reason },
    actor: actorOf(user),
  })
  const weeks = await repriceWeeks(barberId, start, end)
  revalidatePath("/team/sickness")
  revalidatePath("/admin/wages")
  return { ok: true, message: weeks ? `Recorded. ${weeks} wage week(s) recalculated.` : "Recorded." }
}

/** Manager or HR confirms a sickness absence (including one the apprentice logged). */
export async function confirmSickness(_: Result | null, formData: FormData): Promise<Result> {
  const user = await requireUser()
  const leaveId = Number(formData.get("leaveRequestId"))
  const [leave] = await db
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.id, leaveId), eq(leaveRequests.kind, "sickness")))
  if (!leave) return { ok: false, error: "Absence not found." }
  if (!(await canManageSicknessFor(user, leave.barberId)))
    return { ok: false, error: "You can't confirm sickness for this person." }
  const ev = readEvidence(formData)
  if ("error" in ev) return { ok: false, error: ev.error as string }

  const [existing] = await db.select().from(sicknessAbsences).where(eq(sicknessAbsences.leaveRequestId, leaveId))
  const now = new Date()
  const confirm = {
    ...ev,
    confirmedAt: existing?.confirmedAt ?? now,
    confirmedByUserId: existing?.confirmedByUserId ?? user.id,
    confirmedByName: existing?.confirmedByName ?? actorOf(user).name,
    updatedAt: now,
  }
  if (existing) await db.update(sicknessAbsences).set(confirm).where(eq(sicknessAbsences.id, existing.id))
  else await db.insert(sicknessAbsences).values({ leaveRequestId: leaveId, barberId: leave.barberId, ...confirm })

  await audit({
    barberId: leave.barberId,
    entity: "sickness",
    entityId: leaveId,
    action: existing?.confirmedAt ? "evidence-updated" : "confirmed",
    summary: existing?.confirmedAt
      ? `Sickness evidence updated (${ev.evidence})`
      : `Sickness ${String(leave.startDate)} to ${String(leave.endDate)} confirmed (${ev.evidence})`,
    detail: { ...ev, before: existing ? { evidence: existing.evidence, fitNoteFrom: existing.fitNoteFrom, fitNoteTo: existing.fitNoteTo } : null },
    actor: actorOf(user),
  })
  const weeks = existing?.confirmedAt ? 0 : await repriceWeeks(leave.barberId, String(leave.startDate), String(leave.endDate))
  revalidatePath("/team/sickness")
  revalidatePath("/admin/wages")
  return { ok: true, message: weeks ? `Confirmed. ${weeks} wage week(s) recalculated.` : "Saved." }
}

/** HR adds a new effective-dated SSP rule (never edits an old one). */
export async function addSspRate(_: Result | null, formData: FormData): Promise<Result> {
  const user = await requireUser()
  if (!canManagePay(user)) return { ok: false, error: "Only HR can change SSP rules." }
  const effectiveFrom = String(formData.get("effectiveFrom") ?? "")
  const weeklyRate = Number(formData.get("weeklyRate"))
  const awePercent = Number(formData.get("awePercent"))
  const waitingDays = Number(formData.get("waitingDays"))
  const lelRaw = String(formData.get("lowerEarningsLimit") ?? "").trim()
  const lel = lelRaw === "" ? null : Number(lelRaw)
  const maxWeeks = Number(formData.get("maxWeeks"))
  const aweWeeks = Number(formData.get("aweWeeks"))
  const note = String(formData.get("note") ?? "").trim().slice(0, 300) || null
  if (!isIsoDate(effectiveFrom)) return { ok: false, error: "Enter the date the rule starts." }
  if (!(weeklyRate > 0 && weeklyRate < 1000)) return { ok: false, error: "Enter a weekly rate between £0 and £1,000." }
  if (!Number.isInteger(awePercent) || awePercent < 1 || awePercent > 100) return { ok: false, error: "AWE percentage must be 1–100." }
  if (!Number.isInteger(waitingDays) || waitingDays < 0 || waitingDays > 7) return { ok: false, error: "Waiting days must be 0–7." }
  if (lel != null && !(lel >= 0 && lel < 1000)) return { ok: false, error: "Lower earnings limit must be blank or £0–£1,000." }
  if (!Number.isInteger(maxWeeks) || maxWeeks < 1 || maxWeeks > 52) return { ok: false, error: "Maximum weeks must be 1–52." }
  if (!Number.isInteger(aweWeeks) || aweWeeks < 1 || aweWeeks > 52) return { ok: false, error: "AWE weeks must be 1–52." }

  const [row] = await db
    .insert(sspRates)
    .values({
      effectiveFrom,
      weeklyRate: weeklyRate.toFixed(2),
      awePercent,
      waitingDays,
      lowerEarningsLimit: lel == null ? null : lel.toFixed(2),
      maxWeeks,
      aweWeeks,
      note,
      createdByName: actorOf(user).name,
    })
    .returning({ id: sspRates.id })
  await audit({
    barberId: null,
    entity: "ssp_rate",
    entityId: row.id,
    action: "added",
    summary: `SSP rule from ${effectiveFrom}: £${weeklyRate.toFixed(2)}/week or ${awePercent}% AWE, ${waitingDays} waiting days, LEL ${lel == null ? "none" : `£${lel.toFixed(2)}`}, max ${maxWeeks} weeks`,
    detail: { effectiveFrom, weeklyRate, awePercent, waitingDays, lel, maxWeeks, aweWeeks, note },
    actor: actorOf(user),
  })
  revalidatePath("/team/sickness")
  return { ok: true, message: "SSP rule added. Weeks already calculated keep their figures until recalculated." }
}
