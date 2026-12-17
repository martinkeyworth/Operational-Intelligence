// Derives Stage 10 history from records that already exist in production.
// Pure: the backfill script and the tests both call deriveHistory().
//
// Rules:
// - Never invent a value. A value with no evidence is written as null
//   (Unknown) or left out, and listed as a gap for HR.
// - A real value whose start date isn't evidenced is written with
//   dateEvidenced=false, and `evidence` says what bound the date is.
// - Output is deterministic, so re-running the backfill with
//   ON CONFLICT DO NOTHING never duplicates a row.

import { addDays, type ISODate, type LifecycleState } from "./types"

export type RawBarber = {
  id: number
  name: string
  siteId: number | null
  role: string | null
  active: boolean
  isApprentice: boolean
  barberPct: number | null
  splitSetAt: ISODate | null
  userId: string | null
  managerUserId: string | null
  startDate: ISODate | null
  apprenticeStartDate: ISODate | null
  leavingDate: ISODate | null
  createdAt: ISODate
}
export type RawUser = { id: string; suspendedAt: ISODate | null }
export type RawPayslip = { id: number; barberId: number; payDate: ISODate; rate: number | null; supersedesId: number | null; deletedAt: string | null }
export type RawPayRate = { barberId: number; hourlyRate: number; contractedHours: number | null; effectiveFrom: ISODate }

export type RawData = { barbers: RawBarber[]; users: RawUser[]; payslips: RawPayslip[]; payRates: RawPayRate[]; noManagerRequired?: number[] }

/**
 * Facts HR stated that no table holds. Each one cites its audit entry. Only
 * Leland's move is recorded here (audit 130 and 186, Martin, 16 Dec 2026).
 */
export type StatedMove = {
  barberId: number
  auditIds: number[]
  employed: { siteId: number; managerUserId: string; role: string }
  selfEmployed: { siteId: number; managerUserId: string; role: string }
}

export const LELAND_ID = 11
export const COSMIN_USER_ID = "BxyGXuzBEpMiUXgT8TvB6lnoF7HWpIaB"
export const ROSSCO_USER_ID = "tDNY9w6SLqLsJdNY9RCa4gSifwm7nWCG"

export const STATED_MOVES: StatedMove[] = [
  {
    barberId: LELAND_ID,
    auditIds: [130, 186],
    employed: { siteId: 1, managerUserId: COSMIN_USER_ID, role: "Apprentice" },
    selfEmployed: { siteId: 2, managerUserId: ROSSCO_USER_ID, role: "Barber" },
  },
]

export const BACKFILL_ACTOR = "stage-10-backfill"

export type AttrRow = {
  barberId: number
  attr: "employmentType" | "siteId" | "managerId" | "role" | "payBasis" | "weeklyHours"
  value: unknown
  effectiveFrom: ISODate
  dateEvidenced: boolean
  evidence: string
}
export type LifecycleRow = {
  barberId: number
  episode: number
  fromState: LifecycleState | null
  state: LifecycleState
  effectiveFrom: ISODate
  dateEvidenced: boolean
  evidence: string
}
export type RouteRow = { payslipId: number; managerUserId: string | null; managerUnableReason: string | null; individualUnableReason: string | null }
export type Gap = { barberId: number; name: string; field: string; detail: string }

export type Derived = { attrs: AttrRow[]; lifecycle: LifecycleRow[]; routes: RouteRow[]; gaps: Gap[] }

/** Weekly payslips carry a pay date only (period_start/period_end are empty), so the week before the pay date is the evidenced period. */
export function payslipPeriod(payDate: ISODate): { start: ISODate; end: ISODate } {
  return { start: addDays(payDate, -6), end: payDate }
}

export function livePayslips(payslips: readonly RawPayslip[]): RawPayslip[] {
  const superseded = new Set(payslips.filter((p) => p.supersedesId != null).map((p) => p.supersedesId))
  return payslips.filter((p) => !p.deletedAt && !superseded.has(p.id))
}

function managerAt(attrs: readonly AttrRow[], barberId: number, date: ISODate): string | null {
  const rows = attrs
    .filter((r) => r.barberId === barberId && r.attr === "managerId" && r.effectiveFrom <= date)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))
  return (rows[0]?.value as string | null | undefined) ?? null
}

export function deriveHistory(raw: RawData, stated: readonly StatedMove[] = STATED_MOVES): Derived {
  const attrs: AttrRow[] = []
  const lifecycle: LifecycleRow[] = []
  const gaps: Gap[] = []
  const users = new Map(raw.users.map((u) => [u.id, u]))
  const slips = livePayslips(raw.payslips)
  const noManagerRequired = new Set(raw.noManagerRequired ?? [])

  for (const b of raw.barbers) {
    const own = slips.filter((p) => p.barberId === b.id).sort((x, y) => (x.payDate < y.payDate ? -1 : 1))
    const rates = raw.payRates.filter((r) => r.barberId === b.id).sort((x, y) => (x.effectiveFrom < y.effectiveFrom ? -1 : 1))
    const move = stated.find((m) => m.barberId === b.id)
    const recordStart = b.startDate ?? b.createdAt
    const recordStartNote = b.startDate ? `start date on record (${b.startDate})` : `record created ${b.createdAt}; no start date on record`
    const gap = (field: string, detail: string) => gaps.push({ barberId: b.id, name: b.name, field, detail })
    const add = (row: Omit<AttrRow, "barberId">) => attrs.push({ barberId: b.id, ...row })

    const firstSlip = own[0]
    const lastSlip = own[own.length - 1]
    const employedFrom = firstSlip ? payslipPeriod(firstSlip.payDate).start : rates[0]?.effectiveFrom
    const employedEvidence = firstSlip
      ? `first payslip paid ${firstSlip.payDate} (${own.length} payslips to ${lastSlip.payDate}); employment may have started earlier`
      : rates[0]
        ? `first hourly pay rate effective ${rates[0].effectiveFrom}`
        : ""
    // Earliest evidence the person was working here: current values are shown from then.
    const activeFrom = employedFrom && employedFrom < recordStart ? employedFrom : recordStart
    const activeNote = employedFrom && employedFrom < recordStart ? employedEvidence : recordStartNote

    if (move && firstSlip) {
      // Employed period, evidenced by payslips; then the stated move.
      const movedBound = addDays(lastSlip.payDate, 1)
      const moveNote = `moved to self-employed after the last payslip (${lastSlip.payDate}); exact date not evidenced (audit ${move.auditIds.join(", ")})`
      add({ attr: "employmentType", value: "employed", effectiveFrom: employedFrom!, dateEvidenced: false, evidence: employedEvidence })
      add({ attr: "siteId", value: move.employed.siteId, effectiveFrom: employedFrom!, dateEvidenced: false, evidence: `${employedEvidence}; site per audit ${move.auditIds[0]}` })
      add({ attr: "managerId", value: move.employed.managerUserId, effectiveFrom: employedFrom!, dateEvidenced: false, evidence: `${employedEvidence}; manager per audit ${move.auditIds[1]}` })
      add({ attr: "role", value: move.employed.role, effectiveFrom: employedFrom!, dateEvidenced: false, evidence: `${employedEvidence}; role per audit ${move.auditIds[0]}` })
      if (firstSlip.rate != null) add({ attr: "payBasis", value: { kind: "hourly", rate: firstSlip.rate }, effectiveFrom: employedFrom!, dateEvidenced: false, evidence: `rate on first payslip (${firstSlip.payDate})` })
      add({ attr: "employmentType", value: "self-employed", effectiveFrom: movedBound, dateEvidenced: false, evidence: moveNote })
      add({ attr: "siteId", value: move.selfEmployed.siteId, effectiveFrom: movedBound, dateEvidenced: false, evidence: moveNote })
      add({ attr: "managerId", value: move.selfEmployed.managerUserId, effectiveFrom: movedBound, dateEvidenced: false, evidence: moveNote })
      add({ attr: "role", value: move.selfEmployed.role, effectiveFrom: movedBound, dateEvidenced: false, evidence: moveNote })
      if (b.barberPct != null) add({ attr: "payBasis", value: { kind: "profit-split", pct: b.barberPct }, effectiveFrom: movedBound, dateEvidenced: false, evidence: `${moveNote}; split ${b.barberPct}% on record` })
      gap("move date", `Employed → self-employed between ${lastSlip.payDate} (last payslip) and today; exact date not evidenced. Shown from ${movedBound}.`)
      if (b.managerUserId && b.managerUserId !== move.selfEmployed.managerUserId) {
        gap("current manager field", "barbers.manager_user_id is Cosmin (set 16 Dec for payslip routing, audit 186); history now carries Cosmin for the employed period and Rossco after the move. Field left unchanged.")
      }
    } else {
      // Employment type: evidenced only by payslips or an hourly pay rate.
      if (employedFrom) {
        add({ attr: "employmentType", value: "employed", effectiveFrom: employedFrom, dateEvidenced: false, evidence: employedEvidence })
        if (lastSlip && !rates.length) {
          add({ attr: "employmentType", value: null, effectiveFrom: addDays(lastSlip.payDate, 1), dateEvidenced: false, evidence: `no payslip after ${lastSlip.payDate}; current type not evidenced` })
          gap("employment type", `Employed per payslips to ${lastSlip.payDate}; current type not evidenced.`)
        }
      } else {
        gap("employment type", "No payslip, pay rate or stated fact shows employed or self-employed.")
      }
      const cur = `current value, assumed unchanged since earliest evidence; not evidenced — ${activeNote}`
      if (b.siteId != null) add({ attr: "siteId", value: b.siteId, effectiveFrom: activeFrom, dateEvidenced: false, evidence: cur })
      else gap("site", "No site on record.")
      if (b.role) add({ attr: "role", value: b.role, effectiveFrom: activeFrom, dateEvidenced: false, evidence: cur })
      if (b.managerUserId) add({ attr: "managerId", value: b.managerUserId, effectiveFrom: activeFrom, dateEvidenced: false, evidence: cur })
      else if (!noManagerRequired.has(b.id)) gap("manager", "No manager on record.")
      // Pay basis: hourly where an hourly rate is on record, else the profit split on record.
      if (rates.length) {
        for (const r of rates) add({ attr: "payBasis", value: { kind: "hourly", rate: r.hourlyRate }, effectiveFrom: r.effectiveFrom, dateEvidenced: true, evidence: "hourly pay rate record" })
      } else if (firstSlip?.rate != null) {
        add({ attr: "payBasis", value: { kind: "hourly", rate: firstSlip.rate }, effectiveFrom: employedFrom!, dateEvidenced: false, evidence: `rate on first payslip (${firstSlip.payDate})` })
      } else if (b.barberPct != null) {
        add({ attr: "payBasis", value: { kind: "profit-split", pct: b.barberPct }, effectiveFrom: b.splitSetAt ?? recordStart, dateEvidenced: !!b.splitSetAt, evidence: b.splitSetAt ? `split set ${b.splitSetAt}; may have applied earlier` : `split on record; date not evidenced — ${recordStartNote}` })
      } else {
        gap("pay basis", "No hourly rate, payslip rate or profit split on record.")
      }
    }
    for (const r of rates) if (r.contractedHours != null) add({ attr: "weeklyHours", value: r.contractedHours, effectiveFrom: r.effectiveFrom, dateEvidenced: true, evidence: "contracted hours on pay rate record" })

    // Lifecycle (one episode; no rehire is evidenced).
    lifecycle.push({ barberId: b.id, episode: 1, fromState: null, state: "active", effectiveFrom: activeFrom, dateEvidenced: false, evidence: activeNote })
    const user = b.userId ? users.get(b.userId) : undefined
    if (!b.active) {
      if (user?.suspendedAt) {
        lifecycle.push({ barberId: b.id, episode: 1, fromState: "active", state: "suspended", effectiveFrom: user.suspendedAt, dateEvidenced: true, evidence: "login suspended (user.suspended_at)" })
        gap("leaving", `Inactive with a suspended login since ${user.suspendedAt}; whether they have left, and when, is not recorded.`)
      } else {
        const bound = b.leavingDate ?? (lastSlip ? addDays(lastSlip.payDate, 1) : null)
        lifecycle.push({
          barberId: b.id, episode: 1, fromState: "active", state: "alumni",
          effectiveFrom: bound ?? b.createdAt,
          dateEvidenced: !!b.leavingDate,
          evidence: b.leavingDate ? "leaving date on record" : lastSlip ? `inactive; no payslip after ${lastSlip.payDate}; leaving date not recorded` : `inactive; leaving date not recorded (shown from record creation ${b.createdAt})`,
        })
        if (!b.leavingDate) gap("leaving date", "Inactive with no leaving date recorded.")
      }
    }
    if (b.active) {
      gap("right to work", "No right-to-work check recorded.")
      gap("contract", "No contract issued/signed record.")
    }
  }

  // Payslip confirmation routes: the manager in force at the payslip period end.
  const routes: RouteRow[] = slips.map((p) => {
    const b = raw.barbers.find((x) => x.id === p.barberId)
    const user = b?.userId ? users.get(b.userId) : undefined
    const mgr = managerAt(attrs, p.barberId, payslipPeriod(p.payDate).end)
    return {
      payslipId: p.id,
      managerUserId: mgr,
      managerUnableReason: mgr
        ? null
        : noManagerRequired.has(p.barberId)
          ? "No manager confirmation required (payslip_person_settings)"
          : "No line manager in force for this period; Stage 8 fallback applies (site manager, then HR)",
      individualUnableReason: !b?.userId ? "No login" : user?.suspendedAt ? "Login suspended" : null,
    }
  })
  return { attrs, lifecycle, routes, gaps }
}
