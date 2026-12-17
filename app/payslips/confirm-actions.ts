"use server"

import { revalidatePath } from "next/cache"
import { and, eq, isNull } from "drizzle-orm"
import { db } from "@/lib/db"
import { apprenticePayslips, payslipConfirmations } from "@/lib/db/schema"
import { getAccessUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { audit } from "@/lib/hr-audit"
import { sendEmail } from "@/lib/email"
import { confirmWriteBlock } from "@/lib/payslip-schema"
import { buildAttestation, checkAttestation } from "@/lib/confirmation-rules-shared"
import { confirmationWriteBlock } from "@/lib/confirmation-store"
import { recordAttestationAudited } from "@/lib/reattestation"
import { payslipValues } from "@/lib/reattestation-shared"
import { getConfirmStatus, getUserEmail } from "@/lib/payslip-confirm"
import { getPayslipOwner } from "@/lib/payslips"
import {
  canConfirm,
  canWithdraw,
  managerTaskTitle,
  individualTaskTitle,
  validateNote,
  validateWithdrawReason,
  type ConfirmSide,
} from "@/lib/payslip-confirm-shared"

export type ConfirmActionState = { ok: boolean; error?: string; message?: string }

const parseSide = (v: FormDataEntryValue | null): ConfirmSide | null =>
  v === "manager" || v === "individual" ? v : null

async function loadSlip(id: number) {
  const [row] = await db
    .select({
      id: apprenticePayslips.id,
      barberId: apprenticePayslips.barberId,
      taxYear: apprenticePayslips.taxYear,
      taxWeek: apprenticePayslips.taxWeek,
      payDate: apprenticePayslips.payDate,
      grossPay: apprenticePayslips.grossPay,
      netPay: apprenticePayslips.netPay,
      totalDeductions: apprenticePayslips.totalDeductions,
      hoursPaid: apprenticePayslips.hoursPaid,
    })
    .from(apprenticePayslips)
    .where(and(eq(apprenticePayslips.id, id), isNull(apprenticePayslips.deletedAt)))
  return row ?? null
}

function refresh(id: number) {
  revalidatePath(`/payslips/${id}`)
  revalidatePath("/payslips")
  revalidatePath("/admin/payslips")
  revalidatePath("/my-work")
  revalidatePath("/team")
}

/** Confirm one side, as the signed-in person themselves. Nobody can confirm for someone else. */
export async function confirmPayslipSide(_prev: ConfirmActionState, fd: FormData): Promise<ConfirmActionState> {
  const user = await getAccessUser()
  if (!user) return { ok: false, error: "Please sign in again." }
  const block = await confirmWriteBlock()
  if (block) return { ok: false, error: block }

  const id = Number(fd.get("payslipId"))
  const side = parseSide(fd.get("side"))
  if (!Number.isInteger(id) || id <= 0 || !side) return { ok: false, error: "Invalid request." }
  const note = validateNote(fd.get("note"))
  if (!note.ok) return { ok: false, error: note.error }
  if (side === "manager") {
    const att = checkAttestation(fd.get("attested"), fd.get("attestationVersion"))
    if (!att.ok) return { ok: false, error: att.error }
    const attBlock = await confirmationWriteBlock()
    if (attBlock) return { ok: false, error: attBlock }
  }

  const slip = await loadSlip(id)
  if (!slip) return { ok: false, error: "Payslip not found." }
  const status = await getConfirmStatus(slip)
  if (!status) return { ok: false, error: "Payslip not found." }
  const s = status[side]
  if (s.state === "confirmed") return { ok: false, error: `Already confirmed by ${s.byName}.` }
  if (!canConfirm(user.id, s)) return { ok: false, error: "Only the named confirmer can confirm this, signed in as themselves." }

  // The partial unique index (payslip_id, side) where withdrawn_at is null
  // refuses a second live confirmation even under a race.
  const [row] = await db
    .insert(payslipConfirmations)
    .values({
      payslipId: id,
      side,
      confirmedByUserId: user.id,
      confirmedByName: user.name,
      confirmerBasis: s.state === "pending" ? s.basis : "self",
      note: note.note,
    })
    .onConflictDoNothing()
    .returning({ id: payslipConfirmations.id })
  if (!row) return { ok: false, error: "This side has just been confirmed by someone else." }

  const attestation =
    side === "manager"
      ? buildAttestation({
          scope: "payslip-manager",
          recordKey: `payslip:${id}`,
          period: String(fd.get("period") ?? ""),
          attestedByUserId: user.id,
          attestedByName: user.name,
          attestedAt: new Date().toISOString(),
          values: payslipValues({ payslipId: id, ...slip }),
        })
      : null
  if (attestation) await recordAttestationAudited(attestation, { id: user.id, name: user.name }, slip.barberId)

  await audit({
    barberId: slip.barberId,
    entity: "payslip",
    entityId: id,
    action: `${side}-confirmed`,
    summary:
      side === "manager"
        ? `Payment confirmed correct by ${user.name}${s.state === "pending" ? ` (${s.basis})` : ""}`
        : `Receipt confirmed by ${user.name}`,
    detail: { confirmationId: row.id, side, note: note.note, attestation },
    actor: { id: user.id, name: user.name },
  })
  refresh(id)
  return { ok: true, message: side === "manager" ? "Payment confirmed." : "Receipt confirmed." }
}

/** Withdraw your own confirmation, with a reason. The row is kept (stamped withdrawn) for the record. */
export async function withdrawPayslipConfirmation(_prev: ConfirmActionState, fd: FormData): Promise<ConfirmActionState> {
  const user = await getAccessUser()
  if (!user) return { ok: false, error: "Please sign in again." }
  const block = await confirmWriteBlock()
  if (block) return { ok: false, error: block }

  const id = Number(fd.get("payslipId"))
  const side = parseSide(fd.get("side"))
  if (!Number.isInteger(id) || id <= 0 || !side) return { ok: false, error: "Invalid request." }
  const reason = validateWithdrawReason(fd.get("reason"))
  if (!reason.ok) return { ok: false, error: reason.error }

  const slip = await loadSlip(id)
  const status = slip ? await getConfirmStatus(slip) : null
  if (!slip || !status) return { ok: false, error: "Payslip not found." }
  const s = status[side]
  if (!canWithdraw(user.id, s)) return { ok: false, error: "Only the person who confirmed can withdraw it." }

  const [row] = await db
    .update(payslipConfirmations)
    .set({ withdrawnAt: new Date(), withdrawnByUserId: user.id, withdrawnByName: user.name, withdrawReason: reason.reason })
    .where(
      and(
        eq(payslipConfirmations.payslipId, id),
        eq(payslipConfirmations.side, side),
        eq(payslipConfirmations.confirmedByUserId, user.id),
        isNull(payslipConfirmations.withdrawnAt),
      ),
    )
    .returning({ id: payslipConfirmations.id })
  if (!row) return { ok: false, error: "Nothing to withdraw." }

  await audit({
    barberId: slip.barberId,
    entity: "payslip",
    entityId: id,
    action: `${side}-confirmation-withdrawn`,
    summary: `${side === "manager" ? "Payment" : "Receipt"} confirmation withdrawn by ${user.name}: ${reason.reason}`,
    detail: {
      confirmationId: row.id,
      side,
      reason: reason.reason,
      previous: s.state === "confirmed" ? { at: s.at, note: s.note } : null,
    },
    actor: { id: user.id, name: user.name },
  })
  refresh(id)
  return { ok: true, message: "Confirmation withdrawn. This side is pending again." }
}

/** HR can remind the pending confirmer by email. HR can never confirm on their behalf. */
export async function remindPayslipConfirmer(_prev: ConfirmActionState, fd: FormData): Promise<ConfirmActionState> {
  const user = await getAccessUser()
  if (!user || !isHrUser(user)) return { ok: false, error: "HR only." }
  const block = await confirmWriteBlock()
  if (block) return { ok: false, error: block }

  const id = Number(fd.get("payslipId"))
  const side = parseSide(fd.get("side"))
  if (!Number.isInteger(id) || id <= 0 || !side) return { ok: false, error: "Invalid request." }
  const slip = await loadSlip(id)
  const status = slip ? await getConfirmStatus(slip) : null
  if (!slip || !status) return { ok: false, error: "Payslip not found." }
  const s = status[side]
  if (s.state !== "pending") return { ok: false, error: "Nothing pending to remind about." }
  const email = await getUserEmail(s.confirmerUserId)
  if (!email) return { ok: false, error: `${s.confirmerName} has no email on file.` }

  const base = process.env.BETTER_AUTH_URL ?? ""
  const owner = await getPayslipOwner(slip.barberId)
  const title =
    side === "manager"
      ? managerTaskTitle(owner?.name ?? "a team member", slip.taxYear, slip.taxWeek)
      : individualTaskTitle(slip.taxYear, slip.taxWeek)
  const res = await sendEmail({
    to: email,
    subject: side === "manager" ? "Please confirm a payslip payment" : "Please confirm you received your pay",
    html: `<p>Hi ${s.confirmerName.split(" ")[0]},</p><p>${title.replace(/\s+/g, " ").trim()} is waiting for you.</p><p><a href="${base}/payslips/${id}">Open the payslip to confirm</a></p><p>Only you can confirm this, signed in as yourself.</p>`,
    kind: "payslip-confirm-reminder",
  })
  if (!res.ok) return { ok: false, error: res.error ?? "Email failed." }

  await audit({
    barberId: slip.barberId,
    entity: "payslip",
    entityId: id,
    action: `${side}-confirmation-reminder`,
    summary: `${user.name} reminded ${s.confirmerName} to confirm the ${side} side`,
    actor: { id: user.id, name: user.name },
  })
  return { ok: true, message: `Reminder sent to ${s.confirmerName}.` }
}
