// Headcount and people KPIs, all derived as-of a date from lifecycle and the
// effective-dated history. No stored headcount numbers anywhere. Every KPI
// carries the person ids behind it so it can be traced to a list.

import { valueAsOf } from "./history-shared"
import { eventsFor, stateAsOf } from "./lifecycle-shared"
import { holidayPosition, isEmployedOn, type PayrollInstruction } from "./payroll-shared"
import { confirmationCompletion } from "./confirm-shared"
import type { Reconciliation } from "./reconcile-shared"
import { eachDay, round2, type ISODate, type LifecycleState, type PeopleData } from "./types"

export type Kpi = { key: string; group: string; label: string; value: string; numeric: number; personIds: string[]; note?: string }

const FULL_TIME_HOURS = 40

function inState(data: PeopleData, date: ISODate, states: LifecycleState[]): string[] {
  return data.people.filter((p) => {
    const s = stateAsOf(data.lifecycle, p.id, date)
    return !!s && states.includes(s.state)
  }).map((p) => p.id)
}

function transitionsInRange(data: PeopleData, to: LifecycleState, from: ISODate, until: ISODate, firstInEpisode = false): string[] {
  const ids = new Set<string>()
  for (const p of data.people) {
    const events = eventsFor(data.lifecycle, p.id)
    for (const e of events) {
      if (e.to !== to || e.effectiveDate <= from || e.effectiveDate > until) continue
      if (firstInEpisode && events.some((x) => x.episode === e.episode && x.to === to && x.effectiveDate < e.effectiveDate)) continue
      ids.add(p.id)
    }
  }
  return [...ids]
}

export function computeKpis(
  data: PeopleData,
  asOf: ISODate,
  rangeFrom: ISODate,
  payroll?: { instruction: PayrollInstruction; recon: Reconciliation },
): Kpi[] {
  const out: Kpi[] = []
  const add = (k: Kpi) => out.push(k)
  const count = (ids: string[]) => String(ids.length)

  const active = inState(data, asOf, ["active"])
  add({ key: "active", group: "Headcount", label: "Active headcount", value: count(active), numeric: active.length, personIds: active })

  const fteIds = active
  const fte = round2(fteIds.reduce((s, id) => s + (valueAsOf(data.changes, id, "weeklyHours", asOf) ?? 0), 0) / FULL_TIME_HOURS)
  add({ key: "fte", group: "Headcount", label: "FTE (40h = 1.0)", value: fte.toFixed(2), numeric: fte, personIds: fteIds })

  for (const site of data.sites) {
    const ids = active.filter((id) => valueAsOf(data.changes, id, "siteId", asOf) === site.id)
    const siteFte = round2(ids.reduce((s, id) => s + (valueAsOf(data.changes, id, "weeklyHours", asOf) ?? 0), 0) / FULL_TIME_HOURS)
    add({ key: `site-${site.id}`, group: "By site", label: site.name, value: `${ids.length} · ${siteFte.toFixed(2)} FTE`, numeric: ids.length, personIds: ids })
  }
  for (const type of ["employed", "self-employed"] as const) {
    const ids = active.filter((id) => valueAsOf(data.changes, id, "employmentType", asOf) === type)
    const typeFte = round2(ids.reduce((s, id) => s + (valueAsOf(data.changes, id, "weeklyHours", asOf) ?? 0), 0) / FULL_TIME_HOURS)
    add({ key: `type-${type}`, group: "By type", label: type === "employed" ? "Employed" : "Self-employed", value: `${ids.length} · ${typeFte.toFixed(2)} FTE`, numeric: ids.length, personIds: ids })
  }

  for (const [key, label, state] of [
    ["candidates", "Candidates", "candidate"],
    ["offers", "Offers out", "offer"],
    ["onboarding", "Onboarding", "onboarding"],
    ["suspended", "Suspended", "suspended"],
    ["alumni", "Alumni", "alumni"],
  ] as const) {
    const ids = inState(data, asOf, [state])
    add({ key, group: "Pipeline & status", label, value: count(ids), numeric: ids.length, personIds: ids })
  }

  const starters = transitionsInRange(data, "active", rangeFrom, asOf, true)
  const leavers = transitionsInRange(data, "leaver", rangeFrom, asOf)
  add({ key: "starters", group: "Movement", label: `Starters since ${rangeFrom}`, value: count(starters), numeric: starters.length, personIds: starters })
  add({ key: "leavers", group: "Movement", label: `Leavers since ${rangeFrom}`, value: count(leavers), numeric: leavers.length, personIds: leavers })
  const avgHead = (inState(data, rangeFrom, ["active", "suspended"]).length + inState(data, asOf, ["active", "suspended"]).length) / 2
  const turnover = avgHead ? round2((leavers.length / avgHead) * 100) : 0
  add({ key: "turnover", group: "Movement", label: "Turnover", value: `${turnover}%`, numeric: turnover, personIds: leavers, note: "Leavers ÷ average headcount (active + suspended) at start and end of range" })

  const onboardingIds = inState(data, asOf, ["onboarding"])
  const tasks = data.onboarding.filter((t) => onboardingIds.includes(t.personId) && t.episode === stateAsOf(data.lifecycle, t.personId, asOf)?.episode)
  const done = tasks.filter((t) => t.doneOn && t.doneOn <= asOf).length
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 100
  add({ key: "onboarding-complete", group: "Onboarding", label: "Onboarding tasks complete", value: `${pct}% (${done}/${tasks.length})`, numeric: pct, personIds: onboardingIds })
  const overdue = data.onboarding.filter((t) => !t.doneOn && t.dueDate < asOf && inState(data, asOf, ["onboarding", "active"]).includes(t.personId) && t.episode === stateAsOf(data.lifecycle, t.personId, asOf)?.episode)
  add({ key: "onboarding-overdue", group: "Onboarding", label: "Overdue onboarding tasks", value: String(overdue.length), numeric: overdue.length, personIds: [...new Set(overdue.map((t) => t.personId))] })

  const employedActive = active.filter((id) => isEmployedOn(data, id, asOf))
  let scheduled = 0
  let sick = 0
  const sickIds = new Set<string>()
  const range = new Set(eachDay(rangeFrom, asOf))
  for (const r of data.rota) {
    if (!employedActive.includes(r.personId) || !range.has(r.date) || !isEmployedOn(data, r.personId, r.date)) continue
    scheduled += r.scheduledHours
    const a = data.absences.find((x) => x.personId === r.personId && x.date === r.date && x.kind === "sick")
    if (a) {
      sick += r.scheduledHours
      sickIds.add(r.personId)
    }
  }
  const absenceRate = scheduled ? round2((sick / scheduled) * 100) : 0
  add({ key: "absence", group: "Absence & holiday", label: "Sickness absence rate", value: `${absenceRate}%`, numeric: absenceRate, personIds: [...sickIds], note: "Sick scheduled hours ÷ scheduled hours, employed only" })

  let liability = 0
  let balance = 0
  for (const id of employedActive) {
    const h = holidayPosition(data, id, asOf)
    if (h.kind === "employed") {
      liability += h.liability
      balance += h.balanceHours
    }
  }
  add({ key: "holiday", group: "Absence & holiday", label: "Holiday balance / liability", value: `${round2(balance)}h · £${round2(liability).toFixed(2)}`, numeric: round2(liability), personIds: employedActive, note: "Employed only — self-employed have no holiday entitlement" })

  if (payroll) {
    const { instruction, recon } = payroll
    add({ key: "payroll", group: "Payroll", label: `Instruction ${instruction.label}`, value: instruction.status === "approved" ? "Approved — draft ready, not sent" : "Draft — awaiting HR approval", numeric: instruction.status === "approved" ? 1 : 0, personIds: instruction.personIds })
    const varIds = recon.rows.filter((r) => r.variances.some((v) => v.material)).map((r) => r.personId)
    add({ key: "variance", group: "Payroll", label: "Payslip variances (material)", value: `${recon.materialCount} · £${recon.varianceValue.toFixed(2)}`, numeric: recon.materialCount, personIds: varIds })
    const periodSlips = data.payslips.filter((p) => p.periodEnd === instruction.periodEnd)
    const c = confirmationCompletion(data, periodSlips)
    add({ key: "confirmations", group: "Payroll", label: "Payslips fully confirmed", value: `${c.pct}% (${c.both}/${c.total}, ${c.unable} unable)`, numeric: c.pct, personIds: [...new Set(periodSlips.map((p) => p.personId))] })
  }
  return out
}
