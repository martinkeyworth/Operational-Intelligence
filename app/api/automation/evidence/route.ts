import { createHash } from "node:crypto"
import { eq, inArray } from "drizzle-orm"
import { strToU8, zipSync } from "fflate"
import { db } from "@/lib/db"
import {
  apprenticeDeclarations,
  apprenticePayslips,
  apprenticeWagePayments,
  apprenticeWageRecords,
  apprenticeWeeklyHours,
  barbers,
  hrAuditLog,
  hrEvidenceExports,
  leaveRequests,
  payslipConfirmations,
  sicknessAbsences,
} from "@/lib/db/schema"
import { getAccessUser } from "@/lib/access"
import { automationWriteBlock } from "@/lib/automation-schema"
import { isHr } from "@/lib/ownership-shared"
import { inScope, overlaps, parseScope, safeFileName, toCsv, type PackScope } from "@/lib/evidence-pack-shared"
import { audit } from "@/lib/hr-audit"

export const runtime = "nodejs"
export const maxDuration = 60

const iso = (v: unknown): string | null => {
  if (!v) return null
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v).slice(0, 10)
}

const keep = <T extends { barberId: number | null }>(scope: PackScope, rows: T[], date: (r: T) => unknown) =>
  rows.filter((r) => inScope(scope, { barberId: r.barberId, date: iso(date(r)) }))

/** HR-only. Builds a zip of one person's pay/HR evidence for a period; every export is audited. */
export async function GET(req: Request) {
  const user = await getAccessUser()
  if (!user || !isHr(user)) return new Response("Not found", { status: 404 })

  const block = await automationWriteBlock()
  if (block) return new Response(block, { status: 503 })

  const url = new URL(req.url)
  const parsed = parseScope({
    barberId: url.searchParams.get("barberId"),
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
  })
  if (!parsed.ok) return new Response(parsed.error, { status: 400 })
  const scope = parsed.scope

  const [person] = await db.select({ id: barbers.id, name: barbers.name }).from(barbers).where(eq(barbers.id, scope.barberId)).limit(1)
  if (!person) return new Response("Not found", { status: 404 })

  const byBarber = <T extends { barberId: unknown }>(t: T) => eq(t.barberId as never, scope.barberId)
  const [payslipsAll, hours, wages, payments, sickness, leave, declarations, auditRows] = await Promise.all([
    db.select().from(apprenticePayslips).where(byBarber(apprenticePayslips)),
    db.select().from(apprenticeWeeklyHours).where(byBarber(apprenticeWeeklyHours)),
    db.select().from(apprenticeWageRecords).where(byBarber(apprenticeWageRecords)),
    db.select().from(apprenticeWagePayments).where(byBarber(apprenticeWagePayments)),
    db.select().from(sicknessAbsences).where(byBarber(sicknessAbsences)),
    db.select().from(leaveRequests).where(byBarber(leaveRequests)),
    db.select().from(apprenticeDeclarations).where(byBarber(apprenticeDeclarations)),
    db.select().from(hrAuditLog).where(byBarber(hrAuditLog)),
  ])

  const payslips = keep(scope, payslipsAll, (r) => r.payDate)
  const payslipIds = payslips.map((p) => p.id)
  const confirmations = payslipIds.length
    ? await db.select().from(payslipConfirmations).where(inArray(payslipConfirmations.payslipId, payslipIds))
    : []
  const leaveInScope = leave.filter((r) => overlaps(scope, { barberId: r.barberId, start: iso(r.startDate), end: iso(r.endDate) }))
  const leaveIds = new Set(leaveInScope.map((l) => l.id))

  const strip = (r: Record<string, unknown>) => {
    const { pdf: _pdf, data: _data, ...rest } = r
    return rest
  }
  const sections: Record<string, Record<string, unknown>[]> = {
    payslips: payslips.map(strip),
    hours: keep(scope, hours, (r) => r.weekEnding),
    wages: keep(scope, wages, (r) => r.weekEnding),
    payments: keep(scope, payments, (r) => r.paidOn),
    ssp: sickness.filter((s) => s.leaveRequestId != null && leaveIds.has(s.leaveRequestId)),
    holiday: leaveInScope,
    declarations: keep(scope, declarations, (r) => r.weekEnding),
    confirmations,
    audit: keep(scope, auditRows, (r) => r.createdAt),
  }

  const files: Record<string, Uint8Array> = {}
  const counts: Record<string, number> = {}
  for (const [name, rows] of Object.entries(sections)) {
    counts[name] = rows.length
    files[`${name}.csv`] = strToU8(toCsv(rows))
  }
  let pdfs = 0
  for (const p of payslips) {
    if (!p.pdf) continue
    files[`payslips/${iso(p.payDate)}_${p.id}_${safeFileName(p.pdfName ?? "payslip.pdf")}`] = new Uint8Array(p.pdf as Buffer)
    pdfs++
  }
  counts.payslipPdfs = pdfs

  const manifest = {
    person: { id: person.id, name: person.name },
    period: { from: scope.from, to: scope.to },
    exportedBy: user.name,
    exportedAt: new Date().toISOString(),
    counts,
    note: "Records are copied as stored. Corrections appear as separate rows (supersedes_id); nothing is edited for the pack.",
  }
  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2))

  const zip = zipSync(files, { level: 6 })
  const fileHash = createHash("sha256").update(zip).digest("hex")

  const [row] = await db
    .insert(hrEvidenceExports)
    .values({
      barberId: person.id,
      periodFrom: scope.from,
      periodTo: scope.to,
      fileHash,
      counts,
      exportedByUserId: user.id,
      exportedByName: user.name,
    })
    .returning({ id: hrEvidenceExports.id })
  await audit({
    barberId: person.id,
    entity: "hr_evidence_export",
    entityId: row.id,
    action: "export",
    summary: `Evidence pack exported for ${person.name} (${scope.from} to ${scope.to})`,
    detail: { counts, fileHash },
    actor: { id: user.id, name: user.name },
  })

  const fileName = `evidence_${safeFileName(person.name)}_${scope.from}_${scope.to}.zip`
  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  })
}
