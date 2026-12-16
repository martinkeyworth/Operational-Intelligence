import "server-only"
import { createHash } from "node:crypto"
import { db } from "@/lib/db"
import { barbers, payslipIntakeItems } from "@/lib/db/schema"
import { automationWriteBlock } from "@/lib/automation-schema"
import { MAX_PDF_BYTES, basename, looksLikePdf, parseRecord, type ParsedRow } from "@/lib/payslip-import-shared"
import { detectDuplicate, detectPerson, intakeErrors, type ExistingIntake, type IntakeSource } from "@/lib/intake-shared"
import { getPayslipFileIndex } from "@/lib/automation"
import { audit } from "@/lib/hr-audit"

export type QueueResult =
  | { ok: true; id: number; status: "queued" | "duplicate"; errors: string[]; duplicateReason: string | null }
  | { ok: false; error: string; status: number }

/**
 * Queue one payslip PDF. Nothing becomes a payslip here: HR approves each item
 * on /automation/intake. Shared by the intake API and HR's upload form.
 */
export async function queueIntake(input: {
  file: File
  recordJson: string | null
  source: IntakeSource
  sourceRef: string | null
  actor: { id: string | null; name: string }
}): Promise<QueueResult> {
  const block = await automationWriteBlock()
  if (block) return { ok: false, error: block, status: 503 }

  const { file } = input
  if (!file || file.size === 0) return { ok: false, error: "No file supplied", status: 400 }
  if (file.size > MAX_PDF_BYTES) return { ok: false, error: `File is over ${MAX_PDF_BYTES / 1024 / 1024}MB`, status: 413 }
  const bytes = Buffer.from(await file.arrayBuffer())
  const pdfOk = looksLikePdf(bytes)
  const fileName = basename(file.name || "payslip.pdf").slice(0, 200)
  const fileHash = createHash("sha256").update(bytes).digest("hex")

  let parsed: ParsedRow | null = null
  if (input.recordJson && input.recordJson.trim()) {
    try {
      parsed = parseRecord(JSON.parse(input.recordJson), 0)
    } catch {
      parsed = { index: 0, record: null, errors: ["Record isn't valid JSON"], warnings: [] } as unknown as ParsedRow
    }
  }
  const rec = parsed?.record ?? null
  const people = await db.select({ id: barbers.id, name: barbers.name }).from(barbers)
  const person = detectPerson(rec?.employee ?? null, people)

  const existing = (await db
    .select({
      id: payslipIntakeItems.id,
      status: payslipIntakeItems.status,
      fileName: payslipIntakeItems.fileName,
      fileHash: payslipIntakeItems.fileHash,
      barberId: payslipIntakeItems.detectedBarberId,
      taxYear: payslipIntakeItems.taxYear,
      taxWeek: payslipIntakeItems.taxWeek,
    })
    .from(payslipIntakeItems)) as ExistingIntake[]
  const payslips = await getPayslipFileIndex()
  const dup = detectDuplicate(
    { fileName, fileHash, barberId: person?.id ?? null, taxYear: rec?.taxYear ?? null, taxWeek: rec?.taxWeek ?? null },
    existing,
    payslips.map((p) => ({ ...p, fileName: p.fileName ?? null })),
  )
  const errors = intakeErrors({ parsed, pdfOk, barberId: person?.id ?? null })

  const [row] = await db
    .insert(payslipIntakeItems)
    .values({
      source: input.source,
      sourceRef: input.sourceRef?.slice(0, 300) ?? null,
      fileName,
      fileHash,
      fileSize: bytes.length,
      pdf: pdfOk ? bytes : null,
      extracted: rec ? (JSON.parse(input.recordJson!) as unknown) : null,
      detectedBarberId: person?.id ?? null,
      detectedName: rec?.employee ?? null,
      taxYear: rec?.taxYear ?? null,
      taxWeek: rec?.taxWeek ?? null,
      status: dup ? "duplicate" : "queued",
      validationErrors: errors,
      duplicateReason: dup?.reason ?? null,
      duplicateOfIntakeId: dup?.intakeId ?? null,
      duplicateOfPayslipId: dup?.payslipId ?? null,
    })
    .returning({ id: payslipIntakeItems.id })

  await audit({
    barberId: person?.id ?? null,
    entity: "payslip-intake",
    entityId: row.id,
    action: dup ? "received-duplicate" : "received",
    summary: `Payslip file ${fileName} received via ${input.source}${dup ? ` (duplicate: ${dup.reason})` : ""}`,
    detail: { sourceRef: input.sourceRef, errors },
    actor: input.actor,
  })
  return { ok: true, id: row.id, status: dup ? "duplicate" : "queued", errors, duplicateReason: dup?.reason ?? null }
}
