// Dual payslip confirmation for employed periods: the manager in force for
// the payslip's period confirms hours/rota, and the individual confirms their
// own payslip. Two different people; neither stands in for the other. If the
// individual can't confirm (no login, suspended), that side stays "unable" —
// it is never filled by anyone else.

import { valueAsOf } from "./history-shared"
import { employedDays, selfEmployedBlock } from "./payroll-shared"
import type { Confirmation, ConfirmSide, ISODate, Payslip, PeopleData } from "./types"

export type SideRequirement = { kind: "assigned"; personId: string } | { kind: "unable"; reason: string }

export type ConfirmRequirement =
  | { kind: "not-applicable"; reason: string }
  | { kind: "required"; payslipId: string; personId: string; manager: SideRequirement; individual: SideRequirement }

/** The manager in force on the last day of the payslip period — not whoever manages the person today. */
export function managerForPeriod(data: PeopleData, personId: string, periodEnd: ISODate): string | null {
  return valueAsOf(data.changes, personId, "managerId", periodEnd)
}

function accountFor(data: PeopleData, personId: string) {
  return data.accounts.find((a) => a.personIds.length === 1 && a.personIds[0] === personId) ?? null
}

/** Last employed day in the payslip period — a mid-period switch to self-employed still leaves the employed days to confirm. */
export function lastEmployedDay(data: PeopleData, payslip: Payslip): ISODate | null {
  const days = employedDays(data, payslip.personId, payslip.periodStart, payslip.periodEnd)
  return days.length ? days[days.length - 1] : null
}

export function requirementFor(data: PeopleData, payslip: Payslip): ConfirmRequirement {
  const anchor = lastEmployedDay(data, payslip)
  if (!anchor) return { kind: "not-applicable", reason: selfEmployedBlock(data, payslip.personId, payslip.periodEnd, "payslip confirmation") ?? "No employed days in this period." }

  const own = accountFor(data, payslip.personId)
  const individual: SideRequirement = !own
    ? { kind: "unable", reason: "No personal login — unable to confirm" }
    : own.suspended || !own.active
      ? { kind: "unable", reason: "Login suspended — unable to confirm" }
      : { kind: "assigned", personId: payslip.personId }

  const mgr = managerForPeriod(data, payslip.personId, anchor)
  let manager: SideRequirement
  if (!mgr) manager = { kind: "unable", reason: "No manager recorded for that period" }
  else if (mgr === payslip.personId) manager = { kind: "unable", reason: "Recorded as their own manager — HR to correct" }
  else {
    const acc = accountFor(data, mgr)
    manager = !acc || acc.suspended || !acc.active ? { kind: "unable", reason: "That period's manager has no working login" } : { kind: "assigned", personId: mgr }
  }
  return { kind: "required", payslipId: payslip.id, personId: payslip.personId, manager, individual }
}

export type ConfirmInput = {
  payslipId: string
  side: ConfirmSide
  confirmerId: string
  /** What the confirmer's screen says they're confirming — must match the record. */
  personId: string
  periodEnd: ISODate
}

export type ConfirmResult = { ok: true; idempotent: boolean; confirmation: Confirmation } | { ok: false; error: string }

/** Validate (and on success build) a confirmation. Rejects every impossible confirmation; retries are idempotent. */
export function confirmPayslip(
  data: PeopleData,
  input: ConfirmInput,
  ctx: { today: ISODate; varianceBlocked: (payslipId: string) => boolean; newId: string },
): ConfirmResult {
  const payslip = data.payslips.find((p) => p.id === input.payslipId)
  if (!payslip) return { ok: false, error: "That payslip doesn't exist." }
  if (payslip.personId !== input.personId || payslip.periodEnd !== input.periodEnd)
    return { ok: false, error: "That payslip belongs to a different person or period." }
  const dupes = data.payslips.filter((p) => p.personId === payslip.personId && p.periodStart === payslip.periodStart && p.periodEnd === payslip.periodEnd)
  if (dupes.length > 1) return { ok: false, error: "There's more than one payslip for this person and period. HR must resolve the duplicate first." }
  if (payslip.periodEnd > ctx.today || payslip.payDate > ctx.today) return { ok: false, error: "That pay period or pay date is in the future." }

  const req = requirementFor(data, payslip)
  if (req.kind === "not-applicable") return { ok: false, error: req.reason }
  const mine = req[input.side]
  const other = req[input.side === "manager" ? "individual" : "manager"]

  const existing = data.confirmations.find((c) => c.payslipId === payslip.id && c.side === input.side)
  if (existing) {
    if (existing.confirmerId === input.confirmerId) return { ok: true, idempotent: true, confirmation: existing }
    return { ok: false, error: "That side is already confirmed and closed." }
  }
  if (payslip.closed) return { ok: false, error: "This payslip is closed." }

  if (mine.kind === "unable")
    return { ok: false, error: `${input.side === "individual" ? "Individual" : "Manager"} side is unable to confirm (${mine.reason}). Nobody else can confirm it for them.` }
  if (input.side === "manager" && input.confirmerId === payslip.personId) return { ok: false, error: "You can't confirm your own payslip as your manager." }
  if (mine.personId !== input.confirmerId) {
    if (other.kind === "assigned" && other.personId === input.confirmerId)
      return { ok: false, error: `You're the ${input.side === "manager" ? "individual" : "manager"} confirmer. One person can't confirm both sides.` }
    return { ok: false, error: `Only the ${input.side === "manager" ? "manager in force for that period" : "person themselves"} can confirm this side.` }
  }
  if (ctx.varianceBlocked(payslip.id)) return { ok: false, error: "This payslip has an unexplained material variance. HR must resolve it first." }

  return { ok: true, idempotent: false, confirmation: { id: ctx.newId, payslipId: payslip.id, side: input.side, confirmerId: input.confirmerId, on: ctx.today } }
}

export type SideState = "confirmed" | "pending" | "unable"

export function confirmationState(data: PeopleData, payslip: Payslip): { manager: SideState; individual: SideState } | null {
  const req = requirementFor(data, payslip)
  if (req.kind === "not-applicable") return null
  const side = (s: ConfirmSide): SideState =>
    data.confirmations.some((c) => c.payslipId === payslip.id && c.side === s) ? "confirmed" : req[s].kind === "unable" ? "unable" : "pending"
  return { manager: side("manager"), individual: side("individual") }
}

export function confirmationCompletion(data: PeopleData, payslips: readonly Payslip[]) {
  let total = 0
  let both = 0
  let unable = 0
  let pending = 0
  for (const p of payslips) {
    const s = confirmationState(data, p)
    if (!s) continue
    total++
    if (s.manager === "confirmed" && s.individual === "confirmed") both++
    if (s.manager === "unable" || s.individual === "unable") unable++
    if (s.manager === "pending" || s.individual === "pending") pending++
  }
  return { total, both, unable, pending, pct: total ? Math.round((both / total) * 100) : 0 }
}
