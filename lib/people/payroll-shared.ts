// Employed route: holiday, sickness/SSP and approved rota hours feed a
// per-period payroll instruction for TaxAssist. Self-employed periods route to
// the profit-split system only. Hard guards keep SSP, holiday, payroll and
// payslip confirmation away from self-employed days — split by effective date.

import { createHash } from "node:crypto"
import { sspDailyRate } from "../ssp-shared"
import { segments, valueAsOf } from "./history-shared"
import { stateAsOf } from "./lifecycle-shared"
import { ruleInForce } from "./guards-shared"
import { eachDay, round2, type ISODate, type InstructionRecord, type PeopleData, type Viewer } from "./types"

export type Route = "payroll" | "profit-split"
export type RouteSegment = { from: ISODate; to: ISODate; route: Route }

export function routeSegments(data: PeopleData, personId: string, from: ISODate, to: ISODate): RouteSegment[] {
  return segments(data.changes, personId, "employmentType", from, to)
    .filter((s) => s.value !== null)
    .map((s) => ({ from: s.from, to: s.to, route: s.value === "employed" ? "payroll" : "profit-split" }))
}

export function isEmployedOn(data: PeopleData, personId: string, date: ISODate): boolean {
  return valueAsOf(data.changes, personId, "employmentType", date) === "employed"
}

export function employedDays(data: PeopleData, personId: string, from: ISODate, to: ISODate): ISODate[] {
  return eachDay(from, to).filter((d) => isEmployedOn(data, personId, d))
}

export type EmployedFeature = "SSP" | "holiday" | "payroll instruction" | "payslip confirmation"

/** Hard guard: refuse an employed-only feature for a self-employed date. */
export function selfEmployedBlock(data: PeopleData, personId: string, date: ISODate, feature: EmployedFeature): string | null {
  const t = valueAsOf(data.changes, personId, "employmentType", date)
  if (t === "employed") return null
  return t === "self-employed"
    ? `${feature} doesn't apply: self-employed on ${date}. Self-employed periods use the profit-split system only.`
    : `${feature} doesn't apply: no employment type recorded on ${date}.`
}

// --- Holiday -----------------------------------------------------------------

export const HOLIDAY_WEEKS = 5.6

export type HolidayPosition =
  | { kind: "not-applicable"; reason: string }
  | { kind: "employed"; entitlementHours: number; accruedHours: number; takenHours: number; balanceHours: number; rate: number | null; liability: number }

/** Leave year = calendar year. Accrues pro-rata over employed days only. */
export function holidayPosition(data: PeopleData, personId: string, asOf: ISODate): HolidayPosition {
  const block = selfEmployedBlock(data, personId, asOf, "holiday")
  if (block) return { kind: "not-applicable", reason: block }
  const yearStart = `${asOf.slice(0, 4)}-01-01`
  const days = employedDays(data, personId, yearStart, asOf)
  const hours = valueAsOf(data.changes, personId, "weeklyHours", asOf) ?? 0
  const entitlement = round2(HOLIDAY_WEEKS * hours)
  const accrued = round2((entitlement * days.length) / 365)
  const daySet = new Set(days)
  const taken = round2(
    data.absences.filter((a) => a.personId === personId && a.kind === "holiday" && daySet.has(a.date)).reduce((s, a) => s + a.hours, 0),
  )
  const pay = valueAsOf(data.changes, personId, "payBasis", asOf)
  const rate = pay?.kind === "hourly" ? pay.rate : null
  const balance = round2(accrued - taken)
  return { kind: "employed", entitlementHours: entitlement, accruedHours: accrued, takenHours: taken, balanceHours: balance, rate, liability: rate ? round2(Math.max(0, balance) * rate) : 0 }
}

// --- Payroll instruction ------------------------------------------------------

export type InstructionLine = {
  personId: string
  name: string
  route: RouteSegment[]
  employedDays: number
  hours: number
  basicPay: number
  holidayHours: number
  holidayPay: number
  sickDays: number
  ssp: number
  gross: number
  ruleVersionIds: string[]
  blockers: string[]
  notes: string[]
}

export type PayrollInstruction = InstructionRecord & {
  label: string
  lines: InstructionLine[]
  totals: { people: number; hours: number; basicPay: number; holidayPay: number; ssp: number; gross: number }
}

const PAYROLL_STATES = ["active", "suspended"]

export function instructionKey(periodStart: ISODate, periodEnd: ISODate): string {
  return `payroll-instruction:${periodStart}:${periodEnd}`
}

export function contentHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}

/** Average weekly earnings from the last 8 employed-period payslips, or null. */
function averageWeekly(data: PeopleData, personId: string, before: ISODate): number | null {
  const prior = data.payslips
    .filter((p) => p.personId === personId && p.periodEnd < before && isEmployedOn(data, personId, p.periodEnd))
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))
    .slice(0, 8)
  if (prior.length < 8) return null
  return round2(prior.reduce((s, p) => s + p.gross, 0) / prior.length)
}

export function buildInstruction(data: PeopleData, periodStart: ISODate, periodEnd: ISODate, label: string): PayrollInstruction {
  const lines: InstructionLine[] = []
  const sspRule = ruleInForce(data.rules, "ssp", periodEnd)
  const nmwApp = ruleInForce(data.rules, "nmw-apprentice", periodEnd)
  const nmwAdult = ruleInForce(data.rules, "nmw-21plus", periodEnd)

  for (const person of data.people) {
    const days = employedDays(data, person.id, periodStart, periodEnd).filter((d) => {
      const st = stateAsOf(data.lifecycle, person.id, d)
      return !!st && PAYROLL_STATES.includes(st.state)
    })
    if (!days.length) continue
    const blockers: string[] = []
    const notes: string[] = []
    const ruleIds = new Set<string>()
    let hours = 0
    let basic = 0
    let holidayHours = 0
    let holidayPay = 0
    const sickDates: ISODate[] = []

    for (const d of days) {
      const pay = valueAsOf(data.changes, person.id, "payBasis", d)
      if (pay?.kind !== "hourly") {
        blockers.push(`No hourly rate in force on ${d}`)
        continue
      }
      const role = valueAsOf(data.changes, person.id, "role", d) ?? ""
      const nmw = /apprentice/i.test(role) ? nmwApp : nmwAdult
      if (nmw) {
        ruleIds.add(nmw.id)
        if (pay.rate < nmw.values.hourly) blockers.push(`Rate £${pay.rate.toFixed(2)} on ${d} is below the minimum wage (£${nmw.values.hourly.toFixed(2)})`)
      }
      const absence = data.absences.find((a) => a.personId === person.id && a.date === d)
      const rota = data.rota.find((r) => r.personId === person.id && r.date === d)
      if (absence?.kind === "holiday") {
        holidayHours += absence.hours
        holidayPay += absence.hours * pay.rate
        continue
      }
      if (absence?.kind === "sick") {
        if ((rota?.scheduledHours ?? 0) > 0) sickDates.push(d)
        continue
      }
      if (rota && rota.workedHours > 0) {
        if (!rota.approved) {
          blockers.push(`Hours on ${d} not approved by the manager`)
          continue
        }
        hours += rota.workedHours
        basic += rota.workedHours * pay.rate
      }
    }

    let ssp = 0
    if (sickDates.length) {
      if (!sspRule) blockers.push("No SSP rule in force")
      else {
        ruleIds.add(sspRule.id)
        const qualifyingDays = data.rota.filter(
          (r) => r.personId === person.id && r.date >= periodStart && r.date <= periodEnd && r.scheduledHours > 0,
        ).length
        const awe = averageWeekly(data, person.id, periodStart)
        let weekly = sspRule.values.weeklyRate
        if (sspRule.values.lowerOf80pct && awe !== null) weekly = Math.min(weekly, round2(awe * 0.8))
        if (awe === null) notes.push("Fewer than 8 prior payslips: SSP uses the flat weekly rate — HR to check")
        const paidDays = Math.max(0, sickDates.length - (sspRule.values.waitingDays ?? 0))
        ssp = round2(sspDailyRate(weekly, qualifyingDays) * paidDays)
      }
    }

    const outside = eachDay(periodStart, periodEnd).filter((d) => !isEmployedOn(data, person.id, d))
    if (outside.length) notes.push(`${outside.length} self-employed day(s) in this period go to profit split, not payroll`)

    lines.push({
      personId: person.id,
      name: person.name,
      route: routeSegments(data, person.id, periodStart, periodEnd),
      employedDays: days.length,
      hours: round2(hours),
      basicPay: round2(basic),
      holidayHours: round2(holidayHours),
      holidayPay: round2(holidayPay),
      sickDays: sickDates.length,
      ssp,
      gross: round2(basic + holidayPay + ssp),
      ruleVersionIds: [...ruleIds].sort(),
      blockers,
      notes,
    })
  }

  const totals = {
    people: lines.length,
    hours: round2(lines.reduce((s, l) => s + l.hours, 0)),
    basicPay: round2(lines.reduce((s, l) => s + l.basicPay, 0)),
    holidayPay: round2(lines.reduce((s, l) => s + l.holidayPay, 0)),
    ssp: round2(lines.reduce((s, l) => s + l.ssp, 0)),
    gross: round2(lines.reduce((s, l) => s + l.gross, 0)),
  }
  const ruleVersionIds = [...new Set(lines.flatMap((l) => l.ruleVersionIds))].sort()
  const key = instructionKey(periodStart, periodEnd)
  const stored = data.instructions.find((i) => i.idempotencyKey === key)
  const hash = contentHash({ periodStart, periodEnd, lines, totals })
  return {
    id: stored?.id ?? `PI-${periodEnd}`,
    periodStart,
    periodEnd,
    label,
    status: stored && stored.contentHash === hash ? stored.status : "draft",
    ruleVersionIds,
    contentHash: hash,
    idempotencyKey: key,
    approvedBy: stored && stored.contentHash === hash ? stored.approvedBy : null,
    approvedAt: stored && stored.contentHash === hash ? stored.approvedAt : null,
    personIds: lines.map((l) => l.personId),
    lines,
    totals,
  }
}

export function instructionApprovalBlock(instr: PayrollInstruction, approver: Viewer | null): string | null {
  if (!approver?.isHr) return "Only HR (Martin, Cosmin, Luke) can approve a payroll instruction."
  if (instr.status === "approved") return "Already approved."
  if (!instr.lines.length) return "Nothing to approve: no employed people in this period."
  const blocked = instr.lines.filter((l) => l.blockers.length)
  if (blocked.length) return `Resolve ${blocked.length} blocked line(s) first: ${blocked.map((l) => l.name).join(", ")}.`
  return null
}

export function approveInstruction(instr: PayrollInstruction, approver: Viewer, at: string): PayrollInstruction {
  const block = instructionApprovalBlock(instr, approver)
  if (block) throw new Error(block)
  return { ...instr, status: "approved", approvedBy: approver.personId, approvedAt: at }
}

// --- TaxAssist export + email draft --------------------------------------------

export const TAXASSIST_SEND_FLAG = "TAXASSIST_SEND_ENABLED"
export const TAXASSIST_TO = "payroll@taxassist.example"

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function taxAssistCsv(instr: PayrollInstruction): string {
  const head = ["period_start", "period_end", "person_ref", "name", "hours", "basic_pay", "holiday_hours", "holiday_pay", "sick_days", "ssp", "gross"]
  const rows = instr.lines.map((l) => [instr.periodStart, instr.periodEnd, l.personId, l.name, l.hours, l.basicPay, l.holidayHours, l.holidayPay, l.sickDays, l.ssp, l.gross])
  rows.push([instr.periodStart, instr.periodEnd, "TOTAL", "", instr.totals.hours, instr.totals.basicPay, instr.totals.holidayPay, "", "", instr.totals.ssp, instr.totals.gross])
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n"
}

export type TaxAssistDraft = {
  to: string
  subject: string
  body: string
  attachmentName: string
  attachmentCsv: string
  contentHash: string
  idempotencyKey: string
  /** Always false in Stage 10: there is no send path. */
  sendEnabled: false
}

export function taxAssistDraft(instr: PayrollInstruction): TaxAssistDraft {
  const csv = taxAssistCsv(instr)
  const lines = instr.lines.map((l) => `- ${l.name}: ${l.hours}h worked, ${l.holidayHours}h holiday, ${l.sickDays} sick day(s), gross £${l.gross.toFixed(2)}`)
  return {
    to: TAXASSIST_TO,
    subject: `Payroll instruction — ${instr.label}`,
    body: [
      "Hello TaxAssist,",
      "",
      `Please run payroll for ${instr.label} (${instr.periodStart} to ${instr.periodEnd}).`,
      "",
      ...lines,
      "",
      `Total gross £${instr.totals.gross.toFixed(2)} for ${instr.totals.people} employed people. Self-employed staff are paid through profit split and are not included.`,
      "",
      `Reference: ${instr.idempotencyKey} · content ${instr.contentHash.slice(0, 12)}`,
      instr.approvedBy ? `Approved by HR (${instr.approvedBy}) at ${instr.approvedAt}.` : "NOT YET APPROVED BY HR.",
    ].join("\n"),
    attachmentName: `payroll-${instr.periodStart}-${instr.periodEnd}.csv`,
    attachmentCsv: csv,
    contentHash: contentHash(csv),
    idempotencyKey: `taxassist-export:${instr.periodStart}:${instr.periodEnd}:${instr.contentHash.slice(0, 16)}`,
    sendEnabled: false,
  }
}

/**
 * Why the TaxAssist email can't be sent. Stage 10 has no send path at all;
 * this gate documents the conditions a future send must meet, and every one of
 * them is checked before the flag is even considered.
 */
export function taxAssistSendBlock(
  instr: PayrollInstruction,
  env: { vercelEnv: string | undefined; flag: string | undefined },
  approvedHash: string | null,
): string {
  if (instr.status !== "approved") return "Not approved by HR yet."
  if (!approvedHash || approvedHash !== instr.contentHash) return "The instruction changed after approval. HR must approve it again."
  if (env.vercelEnv !== "production") return "Preview build: nothing is ever sent from here."
  if (env.flag !== "1") return `Real TaxAssist sending is switched off (${TAXASSIST_SEND_FLAG}).`
  return "Real TaxAssist sending isn't built in Stage 10. The approved draft and export are ready to send by hand."
}
