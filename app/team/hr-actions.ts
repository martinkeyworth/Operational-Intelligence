"use server"

import { and, eq, isNull } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { apprenticeDeclarations, apprenticeWagePayments, barbers } from "@/lib/db/schema"
import { requireUser } from "@/lib/access"
import { resolveBarberForUser } from "@/lib/team"
import { canRecordHoursFor, getHoursPerson, getHoursRow } from "@/lib/hours"
import { payWeekWorkingStatus, type WorkingWeekDay } from "@/lib/working-week-shared"
import { londonToday } from "@/lib/pay-rates"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import { isIsoDate, weekEndingFor } from "@/lib/rota-shared"
import {
  compareDeclarations,
  declarationDueDate,
  validateAnswers,
  type DeclarationAnswers,
} from "@/lib/declarations-shared"
import { COMPLIANCE_START_WEEK, runComplianceChecks } from "@/lib/compliance"
import { audit } from "@/lib/hr-audit"
import { notifyCashDisputed, notifyDeclarationFlags, notifyDetailsChanged } from "@/lib/hr-reminders"

type Result = { ok: true } | { ok: false; error: string }

async function myBarber() {
  const user = await requireUser()
  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
  return { user, barber }
}

// --- Stage 07: declarations -------------------------------------------------

export async function submitDeclaration(input: {
  barberId: number
  weekEnding: string
  role: "manager" | "apprentice"
  answers: unknown
}): Promise<Result & { id?: number }> {
  const user = await requireUser()
  const { weekEnding, role } = input
  if (role !== "manager" && role !== "apprentice") return { ok: false, error: "Unknown declaration." }
  if (!isIsoDate(weekEnding) || weekEndingFor(weekEnding) !== weekEnding)
    return { ok: false, error: "That isn't a valid week." }
  const today = londonToday()
  if (weekEnding > weekEndingFor(today)) return { ok: false, error: "You can't declare for a future week." }
  if (weekEnding < COMPLIANCE_START_WEEK) return { ok: false, error: "Declarations start from the week ending 17 Oct 2026." }

  let barberId: number
  if (role === "apprentice") {
    const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
    if (!barber || barber.id !== input.barberId) return { ok: false, error: "You can only declare for yourself." }
    barberId = barber.id
  } else {
    const person = await getHoursPerson(input.barberId)
    if (!person || !canRecordHoursFor(user, person))
      return { ok: false, error: "You can only declare for apprentices you manage." }
    barberId = person.barberId
  }

  const hoursRow = await getHoursRow(barberId, weekEnding)
  const working = payWeekWorkingStatus(weekEnding, (hoursRow?.days as WorkingWeekDay[] | null | undefined) ?? null, today)
  if (!working.complete) return { ok: false, error: working.message ?? "The working week isn't complete yet." }

  const parsed = validateAnswers(input.answers)
  if ("error" in parsed) return { ok: false, error: parsed.error }

  const late = today > declarationDueDate(weekEnding)
  const [row] = await db
    .insert(apprenticeDeclarations)
    .values({
      barberId,
      weekEnding,
      role,
      answers: parsed.answers,
      submittedByUserId: user.id,
      submittedByName: user.name,
      late,
    })
    .onConflictDoNothing()
    .returning({ id: apprenticeDeclarations.id })
  if (!row) return { ok: false, error: "This declaration has already been submitted and can't be changed." }

  await audit({
    barberId,
    entity: "declaration",
    entityId: row.id,
    action: "submitted",
    summary: `${role === "manager" ? "Manager" : "Apprentice"} declaration submitted for week ending ${fmtDay(weekEnding)}${late ? " (late)" : ""}`,
    detail: parsed.answers,
    actor: { id: user.id, name: user.name },
  })

  // Both sides in? Compare now and tell HR straight away about any problem.
  const both = await db
    .select()
    .from(apprenticeDeclarations)
    .where(and(eq(apprenticeDeclarations.barberId, barberId), eq(apprenticeDeclarations.weekEnding, weekEnding)))
  const mgr = both.find((d) => d.role === "manager")
  const app = both.find((d) => d.role === "apprentice")
  if (mgr && app) {
    const cmp = compareDeclarations(mgr.answers as DeclarationAnswers, app.answers as DeclarationAnswers)
    const lines = [
      ...cmp.mismatches.map((q) => `Different answers: ${q}`),
      ...cmp.concerns.map((c) => `Needs review (${c.by.join(" & ")}): ${c.question}`),
    ]
    try {
      await runComplianceChecks()
      await notifyDeclarationFlags(barberId, weekEnding, lines)
    } catch (e) {
      console.error("[declarations] follow-up failed", e)
    }
  }

  revalidatePath("/team")
  revalidatePath("/team/declarations")
  revalidatePath("/admin/compliance")
  return { ok: true, id: row.id }
}

// --- Stage 06: cash receipts ------------------------------------------------

async function myCashPayment(paymentId: number) {
  const { user, barber } = await myBarber()
  if (!barber) return { error: "We couldn't find your staff record." } as const
  const [p] = Number.isInteger(paymentId)
    ? await db
        .select()
        .from(apprenticeWagePayments)
        .where(and(eq(apprenticeWagePayments.id, paymentId), eq(apprenticeWagePayments.barberId, barber.id)))
    : []
  if (!p || p.method !== "cash") return { error: "Unknown cash payment." } as const
  if (p.receivedAt || p.disputedAt) return { error: "You've already responded to this payment." } as const
  return { user, barber, payment: p } as const
}

export async function confirmCashReceived(formData: FormData): Promise<Result> {
  const res = await myCashPayment(Number(formData.get("paymentId")))
  if ("error" in res) return { ok: false, error: res.error ?? "Unknown cash payment." }
  await db
    .update(apprenticeWagePayments)
    .set({ receivedAt: new Date() })
    .where(and(eq(apprenticeWagePayments.id, res.payment.id), isNull(apprenticeWagePayments.receivedAt)))
  await audit({
    barberId: res.barber.id,
    entity: "wage_payment",
    entityId: res.payment.id,
    action: "cash-received",
    summary: `Confirmed receiving ${fmtMoney(Number(res.payment.amount))} cash (receipt ${res.payment.receiptNumber ?? "—"})`,
    actor: { id: res.user.id, name: res.user.name },
  })
  revalidatePath("/team")
  revalidatePath("/team/pay")
  revalidatePath("/admin/wages")
  return { ok: true }
}

export async function disputeCashPayment(formData: FormData): Promise<Result> {
  const res = await myCashPayment(Number(formData.get("paymentId")))
  if ("error" in res) return { ok: false, error: res.error ?? "Unknown cash payment." }
  const reason = String(formData.get("reason") ?? "").trim()
  if (reason.length < 5) return { ok: false, error: "Tell us what's wrong, e.g. the amount you actually got." }
  if (reason.length > 500) return { ok: false, error: "Keep it under 500 characters." }
  await db
    .update(apprenticeWagePayments)
    .set({ disputedAt: new Date(), disputeReason: reason })
    .where(eq(apprenticeWagePayments.id, res.payment.id))
  await audit({
    barberId: res.barber.id,
    entity: "wage_payment",
    entityId: res.payment.id,
    action: "cash-disputed",
    summary: `Disputed cash payment of ${fmtMoney(Number(res.payment.amount))}`,
    detail: { reason },
    actor: { id: res.user.id, name: res.user.name },
  })
  try {
    await runComplianceChecks()
    await notifyCashDisputed(res.payment.id)
  } catch (e) {
    console.error("[cash] dispute follow-up failed", e)
  }
  revalidatePath("/team")
  revalidatePath("/team/pay")
  revalidatePath("/admin/wages")
  return { ok: true }
}

// --- Stage 02: personal details ---------------------------------------------

const DETAIL_FIELDS = [
  { key: "phone", label: "phone number", max: 30 },
  { key: "homeAddress", label: "home address", max: 300 },
  { key: "emergencyContactName", label: "emergency contact name", max: 80 },
  { key: "emergencyContactPhone", label: "emergency contact phone", max: 30 },
] as const

export async function updateMyDetails(formData: FormData): Promise<Result> {
  const { user, barber } = await myBarber()
  if (!barber) return { ok: false, error: "We couldn't find your staff record." }

  const next: Record<string, string | null> = {}
  for (const f of DETAIL_FIELDS) {
    const v = String(formData.get(f.key) ?? "").trim()
    if (v.length > f.max) return { ok: false, error: `Your ${f.label} is too long.` }
    if ((f.key === "phone" || f.key === "emergencyContactPhone") && v && !/^[+\d][\d\s()-]{6,}$/.test(v))
      return { ok: false, error: `Check your ${f.label} — use digits, spaces and + only.` }
    next[f.key] = v || null
  }

  const [current] = await db
    .select({
      phone: barbers.phone,
      homeAddress: barbers.homeAddress,
      emergencyContactName: barbers.emergencyContactName,
      emergencyContactPhone: barbers.emergencyContactPhone,
    })
    .from(barbers)
    .where(eq(barbers.id, barber.id))
  const changed = DETAIL_FIELDS.filter((f) => (current?.[f.key] ?? null) !== next[f.key])
  if (!changed.length) return { ok: true }

  await db
    .update(barbers)
    .set({
      phone: next.phone,
      homeAddress: next.homeAddress,
      emergencyContactName: next.emergencyContactName,
      emergencyContactPhone: next.emergencyContactPhone,
      detailsUpdatedAt: new Date(),
    })
    .where(eq(barbers.id, barber.id))

  await audit({
    barberId: barber.id,
    entity: "personal_details",
    entityId: barber.id,
    action: "updated",
    summary: `Updated their ${changed.map((f) => f.label).join(", ")}`,
    detail: Object.fromEntries(
      changed.map((f) => [f.key, { from: current?.[f.key] ?? null, to: next[f.key] }]),
    ),
    actor: { id: user.id, name: user.name },
  })
  try {
    await notifyDetailsChanged(barber.id, changed.map((f) => f.label))
  } catch (e) {
    console.error("[details] HR notification failed", e)
  }
  revalidatePath("/team")
  return { ok: true }
}
