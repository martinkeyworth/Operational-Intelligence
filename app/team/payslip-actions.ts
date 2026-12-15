"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { canAddPayslips } from "@/lib/access-rules"
import { db } from "@/lib/db"
import { apprenticePayslips } from "@/lib/db/schema"
import { audit } from "@/lib/hr-audit"
import { getPayslipOwner, isSupersedable } from "@/lib/payslips"

export type PayslipFormState = { ok: boolean; error?: string; message?: string }

// Server actions accept up to 1 MB by default; payslip PDFs are usually ~100 KB.
const MAX_PDF_BYTES = 900 * 1024
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function money(fd: FormData, key: string, required: boolean): number | null | string {
  const raw = String(fd.get(key) ?? "").trim()
  if (!raw) return required ? `${key} is required` : null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0 || n > 100000) return `${key} must be a positive amount`
  return Math.round(n * 100) / 100
}

function optDate(fd: FormData, key: string): string | null | Error {
  const raw = String(fd.get(key) ?? "").trim()
  if (!raw) return null
  return ISO_DATE.test(raw) ? raw : new Error(`${key} must be a date`)
}

export async function addPayslip(_prev: PayslipFormState, fd: FormData): Promise<PayslipFormState> {
  const user = await requireUser()
  if (!canAddPayslips(user)) return { ok: false, error: "Only HR (Martin, Cosmin, Luke) can add payslips." }

  const barberId = Number(fd.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: "Unknown apprentice." }
  const owner = await getPayslipOwner(barberId)
  if (!owner) return { ok: false, error: "Unknown apprentice." }
  if (!owner.isApprentice) return { ok: false, error: "Payslips are kept for apprentices only." }

  const payDate = String(fd.get("payDate") ?? "").trim()
  if (!ISO_DATE.test(payDate)) return { ok: false, error: "Pay date is required." }
  const periodStart = optDate(fd, "periodStart")
  const periodEnd = optDate(fd, "periodEnd")
  if (periodStart instanceof Error) return { ok: false, error: "Period start must be a date." }
  if (periodEnd instanceof Error) return { ok: false, error: "Period end must be a date." }
  if (periodStart && periodEnd && periodEnd < periodStart) {
    return { ok: false, error: "Period end is before period start." }
  }

  const fields = {
    grossPay: money(fd, "grossPay", true),
    netPay: money(fd, "netPay", true),
    hoursPaid: money(fd, "hoursPaid", false),
    sspPaid: money(fd, "sspPaid", false),
    tax: money(fd, "tax", false),
    employeeNi: money(fd, "employeeNi", false),
    pension: money(fd, "pension", false),
  }
  for (const v of Object.values(fields)) if (typeof v === "string") return { ok: false, error: v }
  const f = fields as Record<keyof typeof fields, number | null>
  if (f.netPay! > f.grossPay!) return { ok: false, error: "Net pay can't be more than gross pay." }

  const taxCode = String(fd.get("taxCode") ?? "").trim().slice(0, 12) || null
  const note = String(fd.get("note") ?? "").trim().slice(0, 500) || null

  const supersedesRaw = String(fd.get("supersedesId") ?? "").trim()
  const supersedesId = supersedesRaw ? Number(supersedesRaw) : null
  if (supersedesId != null) {
    if (!Number.isInteger(supersedesId) || !(await isSupersedable(barberId, supersedesId))) {
      return { ok: false, error: "That payslip can't be corrected (already superseded or not theirs)." }
    }
  }

  let pdf: Buffer | null = null
  let pdfName: string | null = null
  const file = fd.get("pdf")
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_PDF_BYTES) return { ok: false, error: "PDF must be under 900 KB." }
    const buf = Buffer.from(await file.arrayBuffer())
    if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") return { ok: false, error: "File must be a PDF." }
    pdf = buf
    pdfName = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "payslip.pdf"
  }

  const [row] = await db
    .insert(apprenticePayslips)
    .values({
      barberId,
      payDate,
      periodStart,
      periodEnd,
      grossPay: String(f.grossPay),
      netPay: String(f.netPay),
      hoursPaid: f.hoursPaid == null ? null : String(f.hoursPaid),
      sspPaid: f.sspPaid == null ? null : String(f.sspPaid),
      tax: f.tax == null ? null : String(f.tax),
      employeeNi: f.employeeNi == null ? null : String(f.employeeNi),
      pension: f.pension == null ? null : String(f.pension),
      taxCode,
      note,
      pdf,
      pdfName,
      pdfSize: pdf?.length ?? null,
      source: "upload",
      supersedesId,
      createdByUserId: user.id,
      createdByName: user.name,
    })
    .returning({ id: apprenticePayslips.id })

  await audit({
    barberId,
    entity: "payslip",
    entityId: row.id,
    action: supersedesId ? "corrected" : "added",
    summary: `Payslip ${payDate} ${supersedesId ? `corrects #${supersedesId}` : "added"} (net £${f.netPay!.toFixed(2)})`,
    detail: { payDate, periodStart, periodEnd, ...f, taxCode, hasPdf: Boolean(pdf), supersedesId },
    actor: { id: user.id, name: user.name },
  })

  revalidatePath("/team")
  return { ok: true, message: supersedesId ? "Correction saved." : "Payslip added." }
}
