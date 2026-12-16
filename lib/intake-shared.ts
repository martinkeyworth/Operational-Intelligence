// Item 1: HR payslip intake queue. Pure, client-safe, tested.
//
// INTAKE CONTRACT (how files arrive). The HR@ mailbox watcher is a SEPARATE
// component outside this app and is NOT built here. It (or HR via the upload
// form) POSTs to /api/intake/payslips:
//   Authorization: Bearer <PAYSLIP_INTAKE_SECRET>
//   multipart/form-data:
//     file       required  one payslip PDF (<= 3MB, must start %PDF)
//     record     optional  JSON: one payslip in the same shape as the bulk
//                          import file rows (employee, tax_week, tax_year, ...)
//     source     optional  "email" (default for the watcher) | "api"
//     sourceRef  optional  e.g. the email Message-ID, for traceability
// The endpoint only QUEUES the file. Nothing becomes a payslip until HR
// approves it on /admin/automation/intake.

import { autoMatch, normName, type ParsedRow } from "./payslip-import-shared"

export type IntakeStatus = "queued" | "imported" | "rejected" | "duplicate"
export const INTAKE_SOURCES = ["email", "upload", "api"] as const
export type IntakeSource = (typeof INTAKE_SOURCES)[number]

export type IntakeCandidate = {
  fileName: string
  fileHash: string
  barberId: number | null
  taxYear: string | null
  taxWeek: number | null
}

export type ExistingIntake = IntakeCandidate & { id: number; status: IntakeStatus }
export type ExistingPayslip = {
  id: number
  barberId: number
  taxYear: string | null
  taxWeek: number | null
  fileName: string | null
}

export type DuplicateHit = { reason: string; intakeId?: number; payslipId?: number }

const sameName = (a: string | null, b: string | null) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Duplicate detection, strongest signal first: identical file bytes, the same
 * file name, or the same person + tax year + week already queued or on file.
 * Rejected intake rows never count (HR may legitimately resend a corrected file).
 */
export function detectDuplicate(
  c: IntakeCandidate,
  intake: ExistingIntake[],
  payslips: ExistingPayslip[],
): DuplicateHit | null {
  const live = intake.filter((i) => i.status !== "rejected")
  const byHash = live.find((i) => i.fileHash === c.fileHash)
  if (byHash) return { reason: `Same file already received (intake #${byHash.id})`, intakeId: byHash.id }
  const byFile = live.find((i) => sameName(i.fileName, c.fileName))
  if (byFile) return { reason: `A file named ${c.fileName} was already received (intake #${byFile.id})`, intakeId: byFile.id }
  const slipByFile = payslips.find((p) => sameName(p.fileName, c.fileName))
  if (slipByFile) return { reason: `A payslip from ${c.fileName} is already on file (#${slipByFile.id})`, payslipId: slipByFile.id }
  if (c.barberId != null && c.taxYear && c.taxWeek != null) {
    const slip = payslips.find((p) => p.barberId === c.barberId && p.taxYear === c.taxYear && p.taxWeek === c.taxWeek)
    if (slip) return { reason: `Payslip for ${c.taxYear} week ${c.taxWeek} is already on file (#${slip.id})`, payslipId: slip.id }
    const queued = live.find(
      (i) => i.barberId === c.barberId && i.taxYear === c.taxYear && i.taxWeek === c.taxWeek,
    )
    if (queued) return { reason: `${c.taxYear} week ${c.taxWeek} is already in the queue (intake #${queued.id})`, intakeId: queued.id }
  }
  return null
}

/** Everything HR must fix before the item can be imported. */
export function intakeErrors(input: {
  parsed: ParsedRow | null
  pdfOk: boolean
  barberId: number | null
}): string[] {
  const errs: string[] = []
  if (!input.pdfOk) errs.push("The file isn't a readable PDF")
  if (!input.parsed) errs.push("No payslip details supplied: HR must enter them")
  else if (!input.parsed.record) errs.push(...input.parsed.errors)
  if (input.barberId == null) errs.push("Person not matched: HR must pick the person record")
  return errs
}

export function detectPerson<T extends { id: number; name: string }>(employee: string | null, people: T[]): T | null {
  if (!employee || !normName(employee)) return null
  return autoMatch(employee, people)
}

export function ageDays(fromIso: string, today: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T12:00:00Z`)
  const b = Date.parse(`${today}T12:00:00Z`)
  return Math.max(0, Math.round((b - a) / 86400000))
}

export type AgeBucket = "0-2 days" | "3-6 days" | "7-13 days" | "14+ days"
export function ageBucket(days: number): AgeBucket {
  if (days >= 14) return "14+ days"
  if (days >= 7) return "7-13 days"
  if (days >= 3) return "3-6 days"
  return "0-2 days"
}

/** Unconfirmed payslip sides: remind from day 3, escalate to HR from day 7 (Stage 8's 7-day flag). */
export function chaseLevel(days: number): "none" | "reminder" | "escalate" {
  if (days >= 7) return "escalate"
  if (days >= 3) return "reminder"
  return "none"
}

export function validateRejectReason(v: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const s = typeof v === "string" ? v.trim() : ""
  if (s.length < 5) return { ok: false, error: "Give a reason (at least 5 characters)." }
  if (s.length > 500) return { ok: false, error: "Keep the reason under 500 characters." }
  return { ok: true, value: s }
}
