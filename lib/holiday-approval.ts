import "server-only"
import { approvalAccrualCheck } from "@/lib/holiday"
import { buildAttestation, checkAttestation } from "@/lib/confirmation-rules-shared"
import { confirmationWriteBlock } from "@/lib/confirmation-store"
import { recordAttestationAudited } from "@/lib/reattestation"
import { holidayValues } from "@/lib/reattestation-shared"
import { audit } from "@/lib/hr-audit"

export type HolidayApprovalRow = {
  id: number
  barberId: number
  startDate: string | Date
  endDate: string | Date
  days: number | string | null
  isApprentice: boolean | null
}

const iso = (d: string | Date) => (typeof d === "string" ? d : d.toISOString().slice(0, 10))

/**
 * Every holiday approval needs the true-and-accurate declaration, a writable
 * attestation store, and (for employed apprentices) enough accrued holiday.
 * Self-employed barbers have no accrual, so only the declaration applies.
 */
export async function holidayApprovalGate(
  fd: FormData,
  row: HolidayApprovalRow,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const att = checkAttestation(fd.get("attested"), fd.get("attestationVersion"))
  if (!att.ok) return att
  const block = await confirmationWriteBlock()
  if (block) return { ok: false, error: block }
  if (row.isApprentice) {
    const accrual = await approvalAccrualCheck(row.barberId, iso(row.startDate), iso(row.endDate))
    if (!accrual.ok) return accrual
  }
  return { ok: true }
}

export async function recordHolidayApprovalAttestation(row: HolidayApprovalRow, actor: { id: string; name: string }) {
  const a = buildAttestation({
    scope: "holiday-approval",
    recordKey: `leave:${row.id}`,
    period: iso(row.startDate),
    attestedByUserId: actor.id,
    attestedByName: actor.name,
    attestedAt: new Date().toISOString(),
    values: holidayValues({ barberId: row.barberId, startDate: iso(row.startDate), endDate: iso(row.endDate), days: Number(row.days ?? 0) }),
  })
  await recordAttestationAudited(a, actor, row.barberId)
  await audit({
    barberId: row.barberId,
    entity: "leave_request",
    entityId: row.id,
    action: "holiday-approved-attested",
    summary: `Holiday ${a.values.startDate} to ${a.values.endDate} approved with declaration (${a.version})`,
    detail: { attestation: a },
    actor,
  })
}
