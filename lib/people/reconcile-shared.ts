// Returned payslips reconciled line-by-line against the approved instruction.
// A material variance (beyond tolerance) blocks completion until explained.

import { round2, type Payslip } from "./types"
import type { InstructionLine, PayrollInstruction } from "./payroll-shared"

export const TOLERANCE = { money: 1.0, hours: 0.25 } as const
export const EXPLANATION_MIN = 10

export type ReconField = "hours" | "gross" | "ssp" | "holidayPay" | "deductions" | "net"

export type Variance = {
  field: ReconField
  expected: number
  actual: number
  diff: number
  material: boolean
  explanation: string | null
}

export type ReconRow = {
  personId: string
  payslipId: string | null
  variances: Variance[]
  materialUnexplained: number
  varianceValue: number
  status: "matched" | "explained" | "blocked" | "missing"
}

/** Explanations keyed `${payslipId}:${field}`. */
export type Explanations = Record<string, string>

export function reconcileLine(line: InstructionLine, payslip: Payslip | null, explanations: Explanations): ReconRow {
  if (!payslip) return { personId: line.personId, payslipId: null, variances: [], materialUnexplained: 0, varianceValue: 0, status: "missing" }
  const pairs: [ReconField, number, number][] = [
    ["hours", line.hours, payslip.hours],
    ["gross", line.gross, payslip.gross],
    ["ssp", line.ssp, payslip.ssp],
    ["holidayPay", line.holidayPay, payslip.holidayPay],
    // Net isn't in the instruction (TaxAssist calculates tax), so check the payslip adds up.
    ["net", round2(payslip.gross - payslip.deductions), payslip.net],
  ]
  // Deductions aren't in the instruction either; they must lie between 0 and gross.
  const deductionsBound = Math.min(Math.max(payslip.deductions, 0), payslip.gross)
  pairs.push(["deductions", round2(deductionsBound), payslip.deductions])
  const variances: Variance[] = []
  for (const [field, expected, actual] of pairs) {
    const diff = round2(actual - expected)
    if (diff === 0) continue
    const tol = field === "hours" ? TOLERANCE.hours : TOLERANCE.money
    const material = Math.abs(diff) > tol
    const text = explanations[`${payslip.id}:${field}`]
    variances.push({ field, expected, actual, diff, material, explanation: text && text.trim().length >= EXPLANATION_MIN ? text.trim() : null })
  }
  const materialUnexplained = variances.filter((v) => v.material && !v.explanation).length
  const varianceValue = round2(variances.filter((v) => v.field !== "hours" && v.material).reduce((s, v) => s + Math.abs(v.diff), 0))
  const status = materialUnexplained ? "blocked" : variances.some((v) => v.material) ? "explained" : "matched"
  return { personId: line.personId, payslipId: payslip.id, variances, materialUnexplained, varianceValue, status }
}

export type Reconciliation = {
  instructionId: string
  rows: ReconRow[]
  unexpectedPayslipIds: string[]
  materialCount: number
  varianceValue: number
  block: string | null
}

export function reconcileInstruction(instr: PayrollInstruction, payslips: readonly Payslip[], explanations: Explanations): Reconciliation {
  const mine = payslips.filter((p) => p.periodStart === instr.periodStart && p.periodEnd === instr.periodEnd)
  const rows = instr.lines.map((l) => reconcileLine(l, mine.find((p) => p.personId === l.personId) ?? null, explanations))
  const unexpected = mine.filter((p) => !instr.personIds.includes(p.personId)).map((p) => p.id)
  const blocked = rows.filter((r) => r.status === "blocked").length
  const missing = rows.filter((r) => r.status === "missing").length
  const parts: string[] = []
  if (missing) parts.push(`${missing} payslip(s) not returned`)
  if (blocked) parts.push(`${blocked} payslip(s) with an unexplained material variance`)
  if (unexpected.length) parts.push(`${unexpected.length} payslip(s) for people not on the instruction`)
  return {
    instructionId: instr.id,
    rows,
    unexpectedPayslipIds: unexpected,
    materialCount: rows.reduce((s, r) => s + r.variances.filter((v) => v.material).length, 0),
    varianceValue: round2(rows.reduce((s, r) => s + r.varianceValue, 0)),
    block: parts.length ? `Can't complete: ${parts.join("; ")}.` : null,
  }
}

/** True when this payslip has an unexplained material variance in its period's reconciliation. */
export function payslipBlockedByVariance(recon: Reconciliation | null, payslipId: string): boolean {
  return !!recon?.rows.some((r) => r.payslipId === payslipId && r.status === "blocked")
}
