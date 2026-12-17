"use server"

import { revalidatePath } from "next/cache"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers } from "@/lib/db/schema"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { audit } from "@/lib/hr-audit"
import { londonToday } from "@/lib/pay-rates"
import { getHolidayRecord } from "@/lib/holiday"
import {
  CONFIRM_MIGRATION_PENDING,
  absenceReasonSchemaReady,
  confirmationWriteBlock,
  recordAbsenceReason,
} from "@/lib/confirmation-store"
import { DEDUCTION_RULE_VERSION, checkReasonConfirmation, decideDay } from "@/lib/holiday-deduction-shared"

export type ReasonState = { ok: boolean; message?: string; error?: string }

/**
 * The person's manager (or HR) confirms why a rostered bank/recognised holiday
 * was not worked. Holiday deducts the rostered hours, subject to available
 * accrued entitlement; any other reason deducts nothing.
 */
export async function confirmAbsenceReason(_prev: ReasonState, fd: FormData): Promise<ReasonState> {
  const user = await requireUser()
  const barberId = Number(fd.get("barberId"))
  const date = String(fd.get("date") ?? "")
  if (!Number.isInteger(barberId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "Invalid request." }

  const checked = checkReasonConfirmation(date, fd.get("reason"))
  if (!checked.ok) return { ok: false, error: checked.error }

  const [person] = await db
    .select({ managerUserId: barbers.managerUserId, userId: barbers.userId })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  if (!person) return { ok: false, error: "Person not found." }
  if (person.userId && person.userId === user.id) return { ok: false, error: "You can't confirm your own absence." }
  if (person.managerUserId !== user.id && !isHrUser(user))
    return { ok: false, error: "Only this person's manager or HR can confirm the reason." }

  const block = (await confirmationWriteBlock()) ?? ((await absenceReasonSchemaReady()) ? null : CONFIRM_MIGRATION_PENDING)
  if (block) return { ok: false, error: block }

  const today = londonToday()
  if (date > today) return { ok: false, error: "You can only confirm a day that has happened." }
  const record = await getHolidayRecord(barberId, today)
  const row = record?.deductionLedger.find((r) => r.date === date)
  if (!record || !row) return { ok: false, error: "That day isn't a bank or recognised holiday in this leave year." }

  // Re-decide with the confirmed reason against the live running balance (before this day's prior deduction).
  const available = (row.figures?.availableHours ?? (row.balanceAfter ?? 0) + row.hoursDeducted)
  const decision = decideDay("employed", { ...row, reason: checked.reason, snapshotHours: null })
  let hoursDeducted = decision.outcome === "deduct" ? decision.hoursToDeduct : 0
  if (hoursDeducted > 0 && hoursDeducted > available + 0.004)
    return {
      ok: false,
      error: `Not enough accrued holiday: requested ${hoursDeducted}h, available ${Math.max(0, Math.round(available * 100) / 100)}h. Record a different reason or ask HR.`,
    }
  hoursDeducted = Math.round(hoursDeducted * 10000) / 10000

  await recordAbsenceReason({
    barberId,
    date,
    reason: checked.reason,
    rosteredHours: row.rosteredHours,
    rotaSource: row.rotaSource,
    hoursDeducted,
    ruleVersion: DEDUCTION_RULE_VERSION,
    userId: user.id,
    userName: user.name,
  })
  await audit({
    barberId,
    entity: "holiday_day_reason",
    entityId: `${barberId}:${date}`,
    action: hoursDeducted > 0 ? "holiday.day_deducted" : "holiday.day_reason_confirmed",
    summary: `${date}: ${checked.reason}${hoursDeducted > 0 ? `, ${hoursDeducted}h deducted` : ", no deduction"} (rostered ${row.rosteredHours}h)`,
    detail: { rule: DEDUCTION_RULE_VERSION, rotaSource: row.rotaSource, publicHoliday: row.publicHoliday },
    actor: { id: user.id, name: user.name },
  })
  revalidatePath("/admin/holiday")
  revalidatePath("/team")
  return { ok: true, message: hoursDeducted > 0 ? `Saved. ${hoursDeducted}h taken from holiday.` : "Saved. No holiday deducted." }
}
