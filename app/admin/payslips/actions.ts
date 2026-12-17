"use server"

import { revalidatePath } from "next/cache"
import { and, count, eq, isNull } from "drizzle-orm"
import { db } from "@/lib/db"
import { apprenticePayslips, barbers, payslipImportBatches, sites } from "@/lib/db/schema"
import { getAccessUser } from "@/lib/access"
import type { AccessUser } from "@/lib/access-types"
import { canManagePayslips } from "@/lib/access-rules"
import { audit } from "@/lib/hr-audit"
import { reattestIfChanged, reopenPayslipManager } from "@/lib/reattestation"
import { payslipKey, payslipValues } from "@/lib/reattestation-shared"
import { payslipSchemaReady, payslipWriteBlock, previewWriteBlock } from "@/lib/payslip-schema"
import { getExistingPayslipKeys, getMatchablePeople, type MatchablePerson } from "@/lib/payslips"
import {
  MAX_PDF_BYTES,
  autoMatch,
  basename,
  classifyImport,
  fromHundredths,
  looksLikePdf,
  normName,
  parseImportFile,
  parseManualPayslip,
  parseRecord,
  suggestMatches,
  type Classification,
} from "@/lib/payslip-import-shared"

async function hrUser(): Promise<AccessUser | null> {
  const user = await getAccessUser()
  return user && canManagePayslips(user) ? user : null
}

const actorOf = (u: AccessUser) => ({ id: u.id, name: u.name })
const NOT_ALLOWED = "Only HR can manage payslips."

function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } }
  return err?.code === "23505" || err?.cause?.code === "23505"
}

async function readPdf(file: FormDataEntryValue | null): Promise<{ bytes: Buffer; name: string } | string | null> {
  if (!file || typeof file === "string" || file.size === 0) return null
  if (file.size > MAX_PDF_BYTES) return `${file.name} is over ${MAX_PDF_BYTES / 1024 / 1024}MB`
  const bytes = Buffer.from(await file.arrayBuffer())
  if (!looksLikePdf(bytes)) return `${file.name} isn't a PDF`
  return { bytes, name: basename(file.name).slice(0, 200) }
}

// --- Bulk import ---------------------------------------------------------

export type ImportPreview =
  | {
      ok: true
      classification: Classification
      matches: Record<string, number | null>
      people: MatchablePerson[]
      suggestions: Record<string, number[]>
      employees: { key: string; label: string; rows: number }[]
      schemaReady: boolean
      writeBlock: string | null
    }
  | { ok: false; error: string }

/**
 * Parse + validate + match + dedupe. Read-only: never writes, so it is safe on
 * a preview build and before the migration.
 */
export async function previewPayslipImport(input: {
  jsonText: string
  pdfNames: string[]
  matches?: Record<string, number | null>
}): Promise<ImportPreview> {
  const user = await hrUser()
  if (!user) return { ok: false, error: NOT_ALLOWED }
  if (typeof input.jsonText !== "string" || input.jsonText.length > 2_000_000) {
    return { ok: false, error: "The JSON file is missing or too large." }
  }
  const pdfNames = (Array.isArray(input.pdfNames) ? input.pdfNames : [])
    .filter((n): n is string => typeof n === "string")
    .slice(0, 2000)

  const parsed = parseImportFile(input.jsonText)
  const people = await getMatchablePeople(user)
  const byId = new Map(people.map((p) => [p.id, p]))

  const employees = new Map<string, { key: string; label: string; rows: number }>()
  for (const r of parsed.rows) {
    if (!r.employee) continue
    const key = normName(r.employee)
    const e = employees.get(key) ?? { key, label: r.employee, rows: 0 }
    e.rows += 1
    employees.set(key, e)
  }

  const matches: Record<string, number | null> = {}
  const suggestions: Record<string, number[]> = {}
  for (const e of employees.values()) {
    const chosen = input.matches?.[e.key]
    if (chosen === null) matches[e.key] = null
    else if (typeof chosen === "number" && byId.has(chosen)) matches[e.key] = chosen
    else matches[e.key] = autoMatch(e.label, people)?.id ?? null
    suggestions[e.key] = suggestMatches(e.label, people).map((p) => p.id)
  }

  const matchedIds = [...new Set(Object.values(matches).filter((v): v is number => v != null))]
  const existingKeys = await getExistingPayslipKeys(matchedIds)
  const classification = classifyImport({ parsed, matches, existingKeys, pdfNames })

  return {
    ok: true,
    classification,
    matches,
    people,
    suggestions,
    employees: [...employees.values()],
    schemaReady: await payslipSchemaReady(),
    writeBlock: await payslipWriteBlock(),
  }
}

export async function startPayslipImportBatch(input: {
  fileName: string
  headerCount: number | null
}): Promise<{ ok: true; batchId: number } | { ok: false; error: string }> {
  const user = await hrUser()
  if (!user) return { ok: false, error: NOT_ALLOWED }
  const block = await payslipWriteBlock()
  if (block) return { ok: false, error: block }
  const [batch] = await db
    .insert(payslipImportBatches)
    .values({
      fileName: String(input.fileName ?? "payslips.json").slice(0, 200),
      headerCount: Number.isInteger(input.headerCount) ? input.headerCount : null,
      createdByUserId: user.id,
      createdByName: user.name,
    })
    .returning({ id: payslipImportBatches.id })
  await audit({
    barberId: null,
    entity: "payslip-import",
    entityId: batch.id,
    action: "started",
    summary: `Payslip import #${batch.id} started (${input.fileName})`,
    actor: actorOf(user),
  })
  return { ok: true, batchId: batch.id }
}

export type ImportRowResult = { status: "created" | "duplicate" | "error"; reason?: string; id?: number }

/**
 * Commit one row. Re-validates everything server-side (the browser preview is
 * never trusted) and relies on the unique index for idempotent re-runs.
 */
export async function importPayslipRow(fd: FormData): Promise<ImportRowResult> {
  const user = await hrUser()
  if (!user) return { status: "error", reason: NOT_ALLOWED }
  const block = await payslipWriteBlock()
  if (block) return { status: "error", reason: block }

  const batchId = Number(fd.get("batchId"))
  const barberId = Number(fd.get("barberId"))
  const [batch] = await db
    .select({ id: payslipImportBatches.id, status: payslipImportBatches.status, by: payslipImportBatches.createdByUserId })
    .from(payslipImportBatches)
    .where(eq(payslipImportBatches.id, batchId))
  if (!batch || batch.status !== "open" || batch.by !== user.id) {
    return { status: "error", reason: "Import batch isn't open" }
  }

  let raw: unknown
  try {
    raw = JSON.parse(String(fd.get("row") ?? ""))
  } catch {
    return { status: "error", reason: "Row isn't valid JSON" }
  }
  const parsed = parseRecord(raw, Number(fd.get("index")) || 0)
  if (!parsed.record) return { status: "error", reason: parsed.errors.join("; ") }
  const rec = parsed.record

  const [person] = await db.select({ id: barbers.id, name: barbers.name }).from(barbers).where(eq(barbers.id, barberId))
  if (!person) return { status: "error", reason: "Person record not found" }

  const pdf = await readPdf(fd.get("pdf"))
  if (pdf == null) return { status: "error", reason: "PDF missing" }
  if (typeof pdf === "string") return { status: "error", reason: pdf }
  if (!rec.pdfCandidates.includes(pdf.name.toLowerCase())) {
    return { status: "error", reason: `PDF ${pdf.name} doesn't match ${rec.pdfCandidates.join(" / ")}` }
  }

  const inserted = await db
    .insert(apprenticePayslips)
    .values({
      barberId,
      taxYear: rec.taxYear,
      taxWeek: rec.taxWeek,
      payDate: rec.payDate,
      hoursPaid: fromHundredths(rec.hours),
      basicHours: fromHundredths(rec.basicHours),
      rate: fromHundredths(rec.rate),
      grossPay: fromHundredths(rec.grossPay),
      tax: fromHundredths(rec.incomeTax),
      employeeNi: fromHundredths(rec.nationalInsurance),
      sspPaid: fromHundredths(rec.ssp),
      sspYtd: fromHundredths(rec.sspYtd),
      pension: fromHundredths(rec.pensionEmployee),
      pensionYtd: fromHundredths(rec.pensionEmployeeYtd),
      totalDeductions: fromHundredths(rec.totalDeductions),
      netPay: fromHundredths(rec.netPay),
      payMethod: rec.payMethod,
      sourceFilename: rec.sourceFilename,
      pdf: pdf.bytes,
      pdfName: pdf.name,
      pdfSize: pdf.bytes.length,
      source: "import",
      importBatchId: batchId,
      createdByUserId: user.id,
      createdByName: user.name,
    })
    .onConflictDoNothing()
    .returning({ id: apprenticePayslips.id })

  if (!inserted.length) return { status: "duplicate", reason: `Already on file for ${rec.taxYear} week ${rec.taxWeek}` }

  await audit({
    barberId,
    entity: "payslip",
    entityId: inserted[0].id,
    action: "imported",
    summary: `Payslip ${rec.taxYear} week ${rec.taxWeek} (paid ${rec.payDate}) imported for ${person.name} in batch #${batchId}`,
    detail: { batchId, sourceFilename: rec.sourceFilename, warnings: parsed.warnings },
    actor: actorOf(user),
  })
  return { status: "created", id: inserted[0].id }
}

export async function finishPayslipImportBatch(input: {
  batchId: number
  outcomes: Record<string, string>
}): Promise<{ ok: true; created: number } | { ok: false; error: string }> {
  const user = await hrUser()
  if (!user) return { ok: false, error: NOT_ALLOWED }
  const block = await payslipWriteBlock()
  if (block) return { ok: false, error: block }
  const outcomes = Object.fromEntries(
    Object.entries(input.outcomes ?? {}).slice(0, 2000).map(([k, v]) => [k.slice(0, 10), String(v).slice(0, 300)]),
  )
  const values = Object.values(outcomes)
  const [{ n }] = await db
    .select({ n: count() })
    .from(apprenticePayslips)
    .where(and(eq(apprenticePayslips.importBatchId, input.batchId), isNull(apprenticePayslips.deletedAt)))
  const duplicates = values.filter((v) => v.startsWith("duplicate")).length
  const errors = values.filter((v) => v.startsWith("error")).length
  const updated = await db
    .update(payslipImportBatches)
    .set({
      status: "complete",
      createdCount: n,
      duplicateCount: duplicates,
      errorCount: errors,
      report: outcomes,
      completedAt: new Date(),
    })
    .where(and(eq(payslipImportBatches.id, input.batchId), eq(payslipImportBatches.createdByUserId, user.id)))
    .returning({ id: payslipImportBatches.id })
  if (!updated.length) return { ok: false, error: "Import batch not found" }
  await audit({
    barberId: null,
    entity: "payslip-import",
    entityId: input.batchId,
    action: "completed",
    summary: `Payslip import #${input.batchId} finished: ${n} created, ${duplicates} duplicate, ${errors} error`,
    actor: actorOf(user),
  })
  revalidatePath("/admin/payslips")
  return { ok: true, created: n }
}

// --- Single add / edit / delete -------------------------------------------

export type PayslipFormState = { ok?: boolean; error?: string; warnings?: string[]; id?: number }

export async function savePayslip(_prev: PayslipFormState, fd: FormData): Promise<PayslipFormState> {
  const user = await hrUser()
  if (!user) return { error: NOT_ALLOWED }
  const block = await payslipWriteBlock()
  if (block) return { error: block }

  const id = Number(fd.get("id")) || null
  const barberId = Number(fd.get("barberId"))
  const fields = Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>
  const { payslip, errors, warnings } = parseManualPayslip(fields)
  if (!payslip) return { error: errors.join(". ") }

  const [person] = await db.select({ id: barbers.id, name: barbers.name }).from(barbers).where(eq(barbers.id, barberId))
  if (!person) return { error: "Choose who this payslip belongs to." }

  const pdf = await readPdf(fd.get("pdf"))
  if (typeof pdf === "string") return { error: pdf }
  const removePdf = fd.get("removePdf") === "on"

  const v = payslip.values
  const money = (h: number | null) => (h == null ? null : fromHundredths(h))
  const row = {
    barberId,
    taxYear: payslip.taxYear,
    taxWeek: payslip.taxWeek,
    payDate: payslip.payDate,
    hoursPaid: money(v.hours),
    basicHours: money(v.basic_hours),
    rate: money(v.rate),
    grossPay: fromHundredths(v.gross_pay!),
    tax: money(v.income_tax),
    employeeNi: money(v.national_insurance),
    sspPaid: money(v.ssp),
    sspYtd: money(v.ssp_ytd),
    pension: money(v.pension_employee),
    pensionYtd: money(v.pension_employee_ytd),
    totalDeductions: money(v.total_deductions),
    netPay: fromHundredths(v.net_pay!),
    payMethod: payslip.payMethod,
    note: payslip.note,
  }
  const label = `${payslip.taxYear} week ${payslip.taxWeek}`

  try {
    if (id == null) {
      const [created] = await db
        .insert(apprenticePayslips)
        .values({
          ...row,
          ...(pdf ? { pdf: pdf.bytes, pdfName: pdf.name, pdfSize: pdf.bytes.length } : {}),
          source: "upload",
          createdByUserId: user.id,
          createdByName: user.name,
        })
        .returning({ id: apprenticePayslips.id })
      await audit({
        barberId,
        entity: "payslip",
        entityId: created.id,
        action: "created",
        summary: `Payslip ${label} added for ${person.name}${pdf ? " with PDF" : ""}`,
        detail: { warnings },
        actor: actorOf(user),
      })
      revalidatePaths(barberId)
      return { ok: true, id: created.id, warnings }
    }

    const [before] = await db
      .select({
        barberId: apprenticePayslips.barberId,
        taxYear: apprenticePayslips.taxYear,
        taxWeek: apprenticePayslips.taxWeek,
        payDate: apprenticePayslips.payDate,
        grossPay: apprenticePayslips.grossPay,
        netPay: apprenticePayslips.netPay,
        totalDeductions: apprenticePayslips.totalDeductions,
        hoursPaid: apprenticePayslips.hoursPaid,
        pdfName: apprenticePayslips.pdfName,
      })
      .from(apprenticePayslips)
      .where(and(eq(apprenticePayslips.id, id), isNull(apprenticePayslips.deletedAt)))
    if (!before) return { error: "That payslip no longer exists." }

    await db
      .update(apprenticePayslips)
      .set({
        ...row,
        ...(pdf
          ? { pdf: pdf.bytes, pdfName: pdf.name, pdfSize: pdf.bytes.length }
          : removePdf
            ? { pdf: null, pdfName: null, pdfSize: null }
            : {}),
        updatedAt: new Date(),
        updatedByName: user.name,
      })
      .where(and(eq(apprenticePayslips.id, id), isNull(apprenticePayslips.deletedAt)))

    // Figures the manager attested changed → invalidate, withdraw the manager-side
    // confirmation so the task reopens for the manager in force, and audit both.
    const [afterFigures] = await db
      .select({
        barberId: apprenticePayslips.barberId,
        payDate: apprenticePayslips.payDate,
        grossPay: apprenticePayslips.grossPay,
        netPay: apprenticePayslips.netPay,
        totalDeductions: apprenticePayslips.totalDeductions,
        hoursPaid: apprenticePayslips.hoursPaid,
      })
      .from(apprenticePayslips)
      .where(eq(apprenticePayslips.id, id))
    if (afterFigures)
      await reattestIfChanged({
        recordKey: payslipKey(id),
        next: payslipValues({ payslipId: id, ...afterFigures }),
        actor: actorOf(user),
        barberId,
        reopen: reopenPayslipManager(id, actorOf(user)),
      })

    const pdfChange = pdf ? (before.pdfName ? "replaced" : "attached") : removePdf && before.pdfName ? "removed" : null
    await audit({
      barberId,
      entity: "payslip",
      entityId: id,
      action: "edited",
      summary: `Payslip ${label} edited for ${person.name}${pdfChange ? ` (PDF ${pdfChange})` : ""}`,
      detail: { before, after: row, pdf: pdfChange, warnings },
      actor: actorOf(user),
    })
    revalidatePaths(barberId, id)
    if (before.barberId !== barberId) revalidatePaths(before.barberId)
    return { ok: true, id, warnings }
  } catch (e) {
    if (isUniqueViolation(e)) return { error: `${person.name} already has a payslip for ${label}.` }
    console.error("[payslips] save failed", e)
    return { error: "Couldn't save the payslip." }
  }
}

export async function deletePayslip(_prev: PayslipFormState, fd: FormData): Promise<PayslipFormState> {
  const user = await hrUser()
  if (!user) return { error: NOT_ALLOWED }
  const block = await payslipWriteBlock()
  if (block) return { error: block }
  const id = Number(fd.get("id"))
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 300)
  if (!reason) return { error: "Give a reason for deleting this payslip." }

  const [row] = await db
    .update(apprenticePayslips)
    .set({ deletedAt: new Date(), deletedByName: user.name })
    .where(and(eq(apprenticePayslips.id, id), isNull(apprenticePayslips.deletedAt)))
    .returning({ barberId: apprenticePayslips.barberId, taxYear: apprenticePayslips.taxYear, taxWeek: apprenticePayslips.taxWeek })
  if (!row) return { error: "That payslip no longer exists." }
  await audit({
    barberId: row.barberId,
    entity: "payslip",
    entityId: id,
    action: "deleted",
    summary: `Payslip ${row.taxYear ?? ""} week ${row.taxWeek ?? ""} deleted: ${reason}`,
    actor: actorOf(user),
  })
  revalidatePaths(row.barberId, id)
  return { ok: true }
}

function revalidatePaths(barberId: number, payslipId?: number) {
  revalidatePath("/admin/payslips")
  revalidatePath("/team")
  revalidatePath(`/admin/team/${barberId}`)
  if (payslipId) revalidatePath(`/payslips/${payslipId}`)
}

// --- Historical person record (e.g. Finlay Wattam) -----------------------

export type PersonFormState = { ok?: boolean; error?: string; id?: number }

/**
 * Create a historical, login-less person record for payslips. Created
 * INACTIVE on purpose: resolveBarberForUser lets a new login claim an
 * unlinked active record by first name, which would expose their payslips.
 */
export async function createHistoricalPerson(_prev: PersonFormState, fd: FormData): Promise<PersonFormState> {
  const user = await hrUser()
  if (!user) return { error: NOT_ALLOWED }
  const block = previewWriteBlock()
  if (block) return { error: block }

  const name = String(fd.get("name") ?? "").trim().replace(/\s+/g, " ").slice(0, 120)
  const siteId = Number(fd.get("siteId"))
  const start = String(fd.get("startDate") ?? "").trim() || null
  const leaving = String(fd.get("leavingDate") ?? "").trim() || null
  const isApprentice = fd.get("isApprentice") === "on"
  if (name.split(" ").length < 2) return { error: "Enter their full name." }
  for (const d of [start, leaving]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) return { error: "Dates must be YYYY-MM-DD." }
  if (start && leaving && leaving < start) return { error: "Leaving date is before the start date." }

  const [site] = await db.select({ id: sites.id }).from(sites).where(eq(sites.id, siteId))
  if (!site) return { error: "Choose a site." }

  const existing = await db.select({ id: barbers.id, name: barbers.name }).from(barbers)
  const dup = existing.find((b) => normName(b.name) === normName(name))
  if (dup) return { error: `${dup.name} already has a record (#${dup.id}) — match the import to that instead.` }

  const [created] = await db
    .insert(barbers)
    .values({
      name,
      siteId,
      role: isApprentice ? "Apprentice" : "Barber",
      active: false,
      isApprentice,
      userId: null,
      apprenticeStartDate: start,
      leavingDate: leaving,
    })
    .returning({ id: barbers.id })
  await audit({
    barberId: created.id,
    entity: "person",
    entityId: created.id,
    action: "created",
    summary: `Historical person record created for ${name} (inactive, no login) for payslip import`,
    actor: actorOf(user),
  })
  revalidatePath("/admin/payslips/import")
  return { ok: true, id: created.id }
}
