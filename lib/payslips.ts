import "server-only"
import { db } from "@/lib/db"
import { apprenticePayslips, barbers } from "@/lib/db/schema"
import { and, desc, eq } from "drizzle-orm"
import type { AccessUser } from "@/lib/access-types"
import { canViewPayslips } from "@/lib/access-rules"

export type PayslipRow = {
  id: number
  payDate: string
  periodStart: string | null
  periodEnd: string | null
  hoursPaid: number | null
  grossPay: number
  sspPaid: number | null
  tax: number | null
  employeeNi: number | null
  pension: number | null
  netPay: number
  taxCode: string | null
  note: string | null
  pdfName: string | null
  hasPdf: boolean
  source: string
  supersededBy: number | null
  createdByName: string | null
  createdAt: string
}

const num = (v: string | null) => (v == null ? null : Number(v))

export async function getPayslipOwner(barberId: number) {
  const [row] = await db
    .select({ userId: barbers.userId, isApprentice: barbers.isApprentice, name: barbers.name })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  return row ?? null
}

/** Payslips for one apprentice, newest first. Returns null when the viewer may not see them. */
export async function getPayslipsFor(user: AccessUser, barberId: number): Promise<PayslipRow[] | null> {
  const owner = await getPayslipOwner(barberId)
  if (!owner || !canViewPayslips(user, owner)) return null
  const rows = await db
    .select({
      id: apprenticePayslips.id,
      payDate: apprenticePayslips.payDate,
      periodStart: apprenticePayslips.periodStart,
      periodEnd: apprenticePayslips.periodEnd,
      hoursPaid: apprenticePayslips.hoursPaid,
      grossPay: apprenticePayslips.grossPay,
      sspPaid: apprenticePayslips.sspPaid,
      tax: apprenticePayslips.tax,
      employeeNi: apprenticePayslips.employeeNi,
      pension: apprenticePayslips.pension,
      netPay: apprenticePayslips.netPay,
      taxCode: apprenticePayslips.taxCode,
      note: apprenticePayslips.note,
      pdfName: apprenticePayslips.pdfName,
      pdfSize: apprenticePayslips.pdfSize,
      source: apprenticePayslips.source,
      supersedesId: apprenticePayslips.supersedesId,
      createdByName: apprenticePayslips.createdByName,
      createdAt: apprenticePayslips.createdAt,
    })
    .from(apprenticePayslips)
    .where(eq(apprenticePayslips.barberId, barberId))
    .orderBy(desc(apprenticePayslips.payDate), desc(apprenticePayslips.id))

  const supersededBy = new Map<number, number>()
  for (const r of rows) if (r.supersedesId) supersededBy.set(r.supersedesId, r.id)

  return rows.map((r) => ({
    id: r.id,
    payDate: r.payDate,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    hoursPaid: num(r.hoursPaid),
    grossPay: Number(r.grossPay),
    sspPaid: num(r.sspPaid),
    tax: num(r.tax),
    employeeNi: num(r.employeeNi),
    pension: num(r.pension),
    netPay: Number(r.netPay),
    taxCode: r.taxCode,
    note: r.note,
    pdfName: r.pdfName,
    hasPdf: (r.pdfSize ?? 0) > 0,
    source: r.source,
    supersededBy: supersededBy.get(r.id) ?? null,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
  }))
}

/** The stored PDF, only for a viewer allowed to see that apprentice's payslips. */
export async function getPayslipPdf(user: AccessUser, payslipId: number) {
  const [row] = await db
    .select({
      barberId: apprenticePayslips.barberId,
      pdf: apprenticePayslips.pdf,
      pdfName: apprenticePayslips.pdfName,
    })
    .from(apprenticePayslips)
    .where(eq(apprenticePayslips.id, payslipId))
  if (!row || !row.pdf) return null
  const owner = await getPayslipOwner(row.barberId)
  if (!owner || !canViewPayslips(user, owner)) return null
  return { pdf: row.pdf, name: row.pdfName ?? `payslip-${payslipId}.pdf`, barberId: row.barberId }
}

/** Whether a payslip id belongs to this apprentice and hasn't already been superseded. */
export async function isSupersedable(barberId: number, payslipId: number): Promise<boolean> {
  const [target] = await db
    .select({ id: apprenticePayslips.id })
    .from(apprenticePayslips)
    .where(and(eq(apprenticePayslips.id, payslipId), eq(apprenticePayslips.barberId, barberId)))
  if (!target) return false
  const [already] = await db
    .select({ id: apprenticePayslips.id })
    .from(apprenticePayslips)
    .where(eq(apprenticePayslips.supersedesId, payslipId))
  return !already
}
