"use server"

import { and, eq, gt, isNull } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { apprenticeRotaChanges, apprenticeRotaPatterns } from "@/lib/db/schema"
import { requireUser } from "@/lib/access"
import { resolveBarberForUser } from "@/lib/team"
import { londonToday } from "@/lib/pay-rates"
import { canManageRotaFor } from "@/lib/rota"
import {
  ROTA_NOTICE_DAYS,
  addDaysIso,
  isIsoDate,
  validateShift,
  type WeekPattern,
} from "@/lib/rota-shared"

type Result = { ok: true } | { ok: false; error: string }

function str(fd: FormData, key: string): string {
  const v = fd.get(key)
  return typeof v === "string" ? v.trim() : ""
}

/**
 * Changes need 7 days' notice. HR (owners + HR lead) can override for an
 * agreed short-notice change, which is then flagged on the record.
 */
function checkNotice(
  date: string,
  overrideRequested: boolean,
  canOverride: boolean,
): { ok: true; shortNotice: boolean } | { ok: false; error: string } {
  const today = londonToday()
  if (date < today) return { ok: false, error: "You can't change a date that has already passed." }
  const earliest = addDaysIso(today, ROTA_NOTICE_DAYS)
  if (date >= earliest) return { ok: true, shortNotice: false }
  if (overrideRequested && canOverride) return { ok: true, shortNotice: true }
  return {
    ok: false,
    error: canOverride
      ? `This is less than ${ROTA_NOTICE_DAYS} days' notice. Tick "agreed short notice" to go ahead.`
      : `Rota changes need ${ROTA_NOTICE_DAYS} days' notice. Ask HR if a shorter-notice change has been agreed.`,
  }
}

export async function saveRotaPattern(formData: FormData): Promise<Result> {
  const user = await requireUser()
  const barberId = Number(str(formData, "barberId"))
  if (!Number.isInteger(barberId) || !(await canManageRotaFor(user, barberId)))
    return { ok: false, error: "You can't edit this rota." }

  const effectiveFrom = str(formData, "effectiveFrom")
  if (!isIsoDate(effectiveFrom)) return { ok: false, error: "Choose the date the rota starts from." }

  const days: WeekPattern = []
  for (let i = 0; i < 7; i++) {
    const start = str(formData, `start${i}`)
    const end = str(formData, `end${i}`)
    if (!start && !end) {
      days.push(null)
      continue
    }
    const err = validateShift(start, end)
    if (err) return { ok: false, error: `Day ${i + 1}: ${err}` }
    days.push({ start, end })
  }
  if (days.every((d) => d === null)) return { ok: false, error: "Add at least one working day." }

  const canOverride = user.isOwner || user.isHrLead
  const notice = checkNotice(effectiveFrom, formData.get("shortNotice") === "on", canOverride)
  if (!notice.ok) return notice

  const [existing] = await db
    .select({ id: apprenticeRotaPatterns.id, acknowledgedAt: apprenticeRotaPatterns.acknowledgedAt })
    .from(apprenticeRotaPatterns)
    .where(and(eq(apprenticeRotaPatterns.barberId, barberId), eq(apprenticeRotaPatterns.effectiveFrom, effectiveFrom)))
  if (existing?.acknowledgedAt)
    return { ok: false, error: "A confirmed rota already starts on that date. Choose a later start date." }

  const values = {
    days,
    note: str(formData, "note").slice(0, 300) || null,
    shortNotice: notice.shortNotice,
    setByUserId: user.id,
    setByName: user.name,
  }
  if (existing) {
    await db.update(apprenticeRotaPatterns).set(values).where(eq(apprenticeRotaPatterns.id, existing.id))
  } else {
    await db.insert(apprenticeRotaPatterns).values({ barberId, effectiveFrom, ...values })
  }

  revalidatePath("/people/rota")
  revalidatePath("/team")
  return { ok: true }
}

export async function saveRotaChange(formData: FormData): Promise<Result> {
  const user = await requireUser()
  const barberId = Number(str(formData, "barberId"))
  if (!Number.isInteger(barberId) || !(await canManageRotaFor(user, barberId)))
    return { ok: false, error: "You can't edit this rota." }

  const date = str(formData, "date")
  if (!isIsoDate(date)) return { ok: false, error: "Choose the date to change." }

  const reason = str(formData, "reason").slice(0, 300)
  if (!reason) return { ok: false, error: "Add a reason for the change." }

  const dayOff = formData.get("dayOff") === "on"
  const start = str(formData, "start")
  const end = str(formData, "end")
  if (!dayOff) {
    const err = validateShift(start, end)
    if (err) return { ok: false, error: err }
  }

  const canOverride = user.isOwner || user.isHrLead
  const notice = checkNotice(date, formData.get("shortNotice") === "on", canOverride)
  if (!notice.ok) return notice

  const [existing] = await db
    .select({ id: apprenticeRotaChanges.id, acknowledgedAt: apprenticeRotaChanges.acknowledgedAt })
    .from(apprenticeRotaChanges)
    .where(and(eq(apprenticeRotaChanges.barberId, barberId), eq(apprenticeRotaChanges.date, date)))
  if (existing?.acknowledgedAt)
    return { ok: false, error: "The change for that date has already been confirmed and can't be edited." }

  const values = {
    startTime: dayOff ? null : start,
    endTime: dayOff ? null : end,
    reason,
    shortNotice: notice.shortNotice,
    setByUserId: user.id,
    setByName: user.name,
  }
  if (existing) {
    await db.update(apprenticeRotaChanges).set(values).where(eq(apprenticeRotaChanges.id, existing.id))
  } else {
    await db.insert(apprenticeRotaChanges).values({ barberId, date, ...values })
  }

  revalidatePath("/people/rota")
  revalidatePath("/team")
  return { ok: true }
}

/** Remove a future pattern or one-off change that the apprentice hasn't confirmed yet. */
export async function removeRotaEntry(formData: FormData): Promise<Result> {
  const user = await requireUser()
  const kind = str(formData, "kind")
  const id = Number(str(formData, "id"))
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Unknown entry." }
  const today = londonToday()

  if (kind === "pattern") {
    const [row] = await db.select().from(apprenticeRotaPatterns).where(eq(apprenticeRotaPatterns.id, id))
    if (!row || !(await canManageRotaFor(user, row.barberId))) return { ok: false, error: "Unknown entry." }
    if (row.acknowledgedAt || String(row.effectiveFrom) <= today)
      return { ok: false, error: "Only a future rota that hasn't been confirmed can be removed." }
    await db
      .delete(apprenticeRotaPatterns)
      .where(and(eq(apprenticeRotaPatterns.id, id), isNull(apprenticeRotaPatterns.acknowledgedAt), gt(apprenticeRotaPatterns.effectiveFrom, today)))
  } else if (kind === "change") {
    const [row] = await db.select().from(apprenticeRotaChanges).where(eq(apprenticeRotaChanges.id, id))
    if (!row || !(await canManageRotaFor(user, row.barberId))) return { ok: false, error: "Unknown entry." }
    if (row.acknowledgedAt || String(row.date) <= today)
      return { ok: false, error: "Only a future change that hasn't been confirmed can be removed." }
    await db
      .delete(apprenticeRotaChanges)
      .where(and(eq(apprenticeRotaChanges.id, id), isNull(apprenticeRotaChanges.acknowledgedAt), gt(apprenticeRotaChanges.date, today)))
  } else {
    return { ok: false, error: "Unknown entry." }
  }

  revalidatePath("/people/rota")
  revalidatePath("/team")
  return { ok: true }
}

/** The signed-in apprentice confirms they've seen every pending rota change. Only their own. */
export async function acknowledgeMyRota(): Promise<Result> {
  const user = await requireUser()
  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
  if (!barber) return { ok: false, error: "We couldn't find your staff record." }

  const now = new Date()
  await Promise.all([
    db
      .update(apprenticeRotaPatterns)
      .set({ acknowledgedAt: now })
      .where(and(eq(apprenticeRotaPatterns.barberId, barber.id), isNull(apprenticeRotaPatterns.acknowledgedAt))),
    db
      .update(apprenticeRotaChanges)
      .set({ acknowledgedAt: now })
      .where(and(eq(apprenticeRotaChanges.barberId, barber.id), isNull(apprenticeRotaChanges.acknowledgedAt))),
  ])

  revalidatePath("/people/rota")
  revalidatePath("/team")
  return { ok: true }
}
