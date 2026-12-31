"use server"

import { revalidatePath } from "next/cache"
import { inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { payrollSummaryBatches, payrollSummaryPeriods } from "@/lib/db/schema"
import { getAccessUser } from "@/lib/access"
import type { AccessUser } from "@/lib/access-types"
import { canManagePayslips } from "@/lib/access-rules"
import { audit } from "@/lib/hr-audit"
import { getMatchablePeople, type MatchablePerson } from "@/lib/payslips"
import { getExistingSummaryKeys, payrollSummaryWriteBlock } from "@/lib/payroll-summary"
import {
  MAX_SUMMARY_BYTES,
  MONEY_COLUMNS,
  SUMMARY_SOURCE,
  SUMMARY_SOURCE_LABEL,
  canCommitSummary,
  classifySummary,
  matchPerson,
  nameKey,
  parseSummaryCsv,
  penceToDecimal,
  reconcile,
  zeroTotals,
  type PersonMatch,
  type Reconciliation,
  type SummaryClassification,
} from "@/lib/payroll-summary-import-shared"

type Overrides = Record<string, number | null>

export type SummaryPreview =
  | {
      ok: true
      classification: SummaryClassification
      reconciliation: Reconciliation
      matches: Record<string, PersonMatch>
      people: MatchablePerson[]
      canCommit: boolean
      writeBlock: string | null
    }
  | { ok: false; error: string }

async function hrOnly(): Promise<AccessUser | null> {
  const user = await getAccessUser()
  return user && canManagePayslips(user) ? user : null
}

/** Auto-match every distinct name, then apply HR's explicit choices (validated ids only). */
function resolveMatches(names: string[], people: MatchablePerson[], overrides: Overrides | undefined) {
  const ids = new Set(people.map((p) => p.id))
  const matches: Record<string, PersonMatch> = {}
  for (const name of names) {
    const key = nameKey(name)
    if (matches[key]) continue
    const auto = matchPerson(name, people)
    const o = overrides?.[key]
    if (o === null) matches[key] = { personId: null, kind: "none", note: "Left unmatched by HR", candidates: [] }
    else if (typeof o === "number" && ids.has(o)) {
      const p = people.find((x) => x.id === o)!
      matches[key] = { personId: o, kind: "hr-chosen", note: `Chosen by HR: ${p.name}` }
    } else matches[key] = auto
  }
  return matches
}

async function build(user: AccessUser, csvText: string, overrides?: Overrides) {
  const parsed = parseSummaryCsv(csvText)
  const people = await getMatchablePeople(user)
  const matches = resolveMatches(
    parsed.rows.map((r) => r.personName).filter(Boolean),
    people,
    overrides,
  )
  const personIds = [...new Set(Object.values(matches).flatMap((m) => (m.personId != null ? [m.personId] : [])))]
  const existingKeys = await getExistingSummaryKeys(personIds)
  const classification = classifySummary({
    parsed,
    matches,
    existingKeys,
    peopleById: new Map(people.map((p) => [p.id, { name: p.name }])),
  })
  const reconciliation = reconcile(parsed, classification)
  return { parsed, people, matches, classification, reconciliation }
}

export async function previewPayrollSummary(input: { csvText: string; overrides?: Overrides }): Promise<SummaryPreview> {
  const user = await hrOnly()
  if (!user) return { ok: false, error: "HR only." }
  if (typeof input.csvText !== "string" || !input.csvText.trim()) return { ok: false, error: "Choose the CSV file first." }
  if (input.csvText.length > MAX_SUMMARY_BYTES) return { ok: false, error: "File is too large (max 2 MB)." }
  const b = await build(user, input.csvText, input.overrides)
  const writeBlock = await payrollSummaryWriteBlock()
  return {
    ok: true,
    classification: b.classification,
    reconciliation: b.reconciliation,
    matches: b.matches,
    people: b.people,
    canCommit: canCommitSummary(b.classification, b.reconciliation) && !writeBlock,
    writeBlock,
  }
}

export type SummaryCommitResult =
  | { ok: true; batchId: number; created: number; duplicates: number; unmatched: number; errors: number }
  | { ok: false; error: string; differences?: Reconciliation["differences"] }

class CommitAbort extends Error {}

/**
 * Commit the rows flagged `create`. Everything is re-derived on the server from
 * the CSV text (the browser preview is never trusted), the totals must
 * reconcile to the penny, and the batch + periods are written in one
 * transaction. Existing periods are never overwritten (ON CONFLICT DO NOTHING);
 * if anything changed since the preview, the whole batch rolls back.
 */
export async function commitPayrollSummary(input: {
  csvText: string
  fileName: string
  overrides?: Overrides
}): Promise<SummaryCommitResult> {
  const user = await hrOnly()
  if (!user) return { ok: false, error: "HR only." }
  const block = await payrollSummaryWriteBlock()
  if (block) return { ok: false, error: block }
  if (typeof input.csvText !== "string" || input.csvText.length > MAX_SUMMARY_BYTES)
    return { ok: false, error: "Choose the CSV file again." }
  const fileName = String(input.fileName ?? "").trim().slice(0, 200) || "payroll-summary.csv"

  const { classification: c, reconciliation: r } = await build(user, input.csvText, input.overrides)
  if (c.fileErrors.length) return { ok: false, error: c.fileErrors.join(" ") }
  if (!r.ok) return { ok: false, error: "Totals don't reconcile — nothing was saved.", differences: r.differences }
  if (c.counts.create === 0) return { ok: false, error: "No rows to create." }

  const createRows = c.rows.filter((x) => x.status === "create")
  const totals = r.commitTotals
  const report = {
    source: SUMMARY_SOURCE,
    rows: c.rows.map((x) => ({ row: x.index, name: x.personName, personId: x.personId, status: x.status, reasons: x.reasons })),
    unmatched: c.unmatched.map((u) => ({ name: u.name, rows: u.rows })),
    reconciliation: { basis: "rows flagged create", file: r.fileTotals, commit: r.commitTotals },
  }

  try {
    const batchId = await db.transaction(async (tx) => {
      const [batch] = await tx
        .insert(payrollSummaryBatches)
        .values({
          sourceFilename: fileName,
          sourceLabel: SUMMARY_SOURCE_LABEL,
          importedByUserId: user.id,
          importedByName: user.name,
          totalRows: c.rows.length,
          createdCount: c.counts.create,
          duplicateCount: c.counts.duplicate,
          unmatchedCount: c.counts.unmatched,
          errorCount: c.counts.error,
          totalGrossPay: penceToDecimal(totals.gross_pay),
          totalIncomeTax: penceToDecimal(totals.income_tax),
          totalEmployeeNic: penceToDecimal(totals.employee_nic),
          totalEmployerNic: penceToDecimal(totals.employer_nic),
          totalNetPay: penceToDecimal(totals.net_pay),
          report,
        })
        .returning({ id: payrollSummaryBatches.id })

      const inserted = await tx
        .insert(payrollSummaryPeriods)
        .values(
          createRows.map((x) => ({
            personId: x.personId!,
            taxYear: x.taxYear!,
            periodType: x.periodType!,
            periodNumber: x.periodNumber!,
            payDate: x.payDate!,
            grossPay: penceToDecimal(x.money!.gross_pay),
            incomeTax: penceToDecimal(x.money!.income_tax),
            employeeNic: penceToDecimal(x.money!.employee_nic),
            employerNic: penceToDecimal(x.money!.employer_nic),
            netPay: penceToDecimal(x.money!.net_pay),
            batchId: batch.id,
            source: SUMMARY_SOURCE,
            sourceLabel: SUMMARY_SOURCE_LABEL,
            isHistorical: true,
            isSummaryDerived: true,
            createdByName: user.name,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: payrollSummaryPeriods.id })

      if (inserted.length !== createRows.length) {
        throw new CommitAbort(
          `${createRows.length - inserted.length} period(s) were stored by someone else since the preview. Nothing was saved — check again.`,
        )
      }

      // Third reconciliation: what Postgres actually stored, summed as numeric.
      const stored = await tx
        .select({
          gross: payrollSummaryPeriods.grossPay,
          tax: payrollSummaryPeriods.incomeTax,
          eeNic: payrollSummaryPeriods.employeeNic,
          erNic: payrollSummaryPeriods.employerNic,
          net: payrollSummaryPeriods.netPay,
        })
        .from(payrollSummaryPeriods)
        .where(inArray(payrollSummaryPeriods.id, inserted.map((i) => i.id)))
      const db_ = zeroTotals()
      const toP = (v: string) => {
        const [w, f = ""] = String(v).split(".")
        return Number(w) * 100 + Number((f + "00").slice(0, 2))
      }
      for (const s of stored) {
        db_.gross_pay += toP(s.gross)
        db_.income_tax += toP(s.tax)
        db_.employee_nic += toP(s.eeNic)
        db_.employer_nic += toP(s.erNic)
        db_.net_pay += toP(s.net)
      }
      const off = MONEY_COLUMNS.filter((col) => db_[col] !== r.fileTotals[col])
      if (off.length) throw new CommitAbort(`Stored totals didn't match the file (${off.join(", ")}). Nothing was saved.`)
      return batch.id
    })

    await audit({
      barberId: null,
      entity: "payroll-summary-import",
      entityId: batchId,
      action: "imported",
      summary: `Payroll summary import #${batchId} (${fileName}): ${c.counts.create} created, ${c.counts.duplicate} duplicate, ${c.counts.unmatched} unmatched, ${c.counts.error} error`,
      detail: {
        source: SUMMARY_SOURCE_LABEL,
        totals: Object.fromEntries(MONEY_COLUMNS.map((col) => [col, penceToDecimal(totals[col])])),
        historical: true,
        summaryDerived: true,
      },
      actor: { id: user.id, name: user.name },
    })
    revalidatePath("/admin/payslips/import-summary")
    revalidatePath("/people", "layout")
    return {
      ok: true,
      batchId,
      created: c.counts.create,
      duplicates: c.counts.duplicate,
      unmatched: c.counts.unmatched,
      errors: c.counts.error,
    }
  } catch (e) {
    if (e instanceof CommitAbort) return { ok: false, error: e.message }
    console.error("[payroll-summary] commit failed", e)
    return { ok: false, error: "Couldn't save the batch. Nothing was saved." }
  }
}
