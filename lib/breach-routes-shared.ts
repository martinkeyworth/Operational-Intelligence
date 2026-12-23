// Breach automation (Martin approved 23 Dec 2026): "all it requires is a flag that
// breach of contract has occurred due to fraudulent payments and then that handles
// the rest". Pure rules only — the server module loads live data and stores the
// result. Nothing here sends, submits or emails anything. Money is integer pence.

import { LATE_CHARGE_COPY, LATE_CHARGE_PERCENT, fmtPence, type BreachRelatesTo } from "@/lib/breach-shared"

// ---- Breach type ------------------------------------------------------------------

export type BreachType = "fraud" | "non-fraud"
export const BREACH_TYPES: BreachType[] = ["fraud", "non-fraud"]
export const BREACH_TYPE_LABEL: Record<BreachType, string> = {
  fraud: "Fraudulent payments",
  "non-fraud": "Non-fraud breach",
}
export const BREACH_TYPE_ROUTE: Record<BreachType, string> = {
  fraud: "Crime-report route: a police / Action Fraud report pack and an owned action for HR to submit it.",
  "non-fraud": "Termination route: termination drafts by employment type, as owned HR actions.",
}
export const isBreachType = (v: unknown): v is BreachType => v === "fraud" || v === "non-fraud"

export type EmploymentKindLike = "employed" | "self-employed" | "sublet" | "unevidenced"
export type RouteKind = "police" | "termination-employed" | "termination-self-employed"

export const ROUTE_LABEL: Record<RouteKind, string> = {
  police: "Police / Action Fraud report",
  "termination-employed": "Termination — employed",
  "termination-self-employed": "Termination of contract — self-employed",
}

/** Which route a flag starts. A non-fraud breach needs an evidenced employment type. */
export function routeFor(type: BreachType, employment: EmploymentKindLike): { ok: true; route: RouteKind } | { ok: false; error: string } {
  if (type === "fraud") return { ok: true, route: "police" }
  if (employment === "employed") return { ok: true, route: "termination-employed" }
  // Sublet holders are on a commercial (non-employment) agreement: same contract-termination route.
  if (employment === "self-employed" || employment === "sublet") return { ok: true, route: "termination-self-employed" }
  return {
    ok: false,
    error: "Record this person's employment type (employed, self-employed or sublet) with evidence first. The termination route depends on it.",
  }
}

// ---- Status flow ------------------------------------------------------------------

export type RouteStatus = "flagged" | "pack-ready" | "submitted" | "reference-recorded" | "drafted" | "issued"
export const POLICE_FLOW: RouteStatus[] = ["flagged", "pack-ready", "submitted", "reference-recorded"]
export const TERMINATION_FLOW: RouteStatus[] = ["flagged", "drafted", "issued"]
export const STATUS_LABEL: Record<RouteStatus, string> = {
  flagged: "Flagged",
  "pack-ready": "Pack ready",
  submitted: "Submitted",
  "reference-recorded": "Reference recorded",
  drafted: "Drafts ready",
  issued: "Issued by HR",
}
export const flowFor = (route: RouteKind) => (route === "police" ? POLICE_FLOW : TERMINATION_FLOW)

/** Forward one step only, and only within the route's own flow. */
export function canAdvance(route: RouteKind, from: RouteStatus, to: RouteStatus): boolean {
  const flow = flowFor(route)
  const i = flow.indexOf(from)
  return i >= 0 && flow[i + 1] === to
}

export function validateReference(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const v = typeof raw === "string" ? raw.trim() : ""
  if (v.length < 3 || v.length > 60 || !/^[A-Za-z0-9][A-Za-z0-9 /._-]*$/.test(v))
    return { ok: false, error: "Enter the reference number exactly as given (3–60 letters, numbers, / . - _)." }
  return { ok: true, value: v }
}

// ---- Force routing ----------------------------------------------------------------

export type PoliceForce = { key: "derbyshire" | "south-yorkshire"; name: string; reportUrl: string }
export const FORCES: Record<PoliceForce["key"], PoliceForce> = {
  derbyshire: {
    key: "derbyshire",
    name: "Derbyshire Police",
    reportUrl: "https://www.derbyshire.police.uk/ro/report/ocr/af/how-to-report-a-crime/",
  },
  "south-yorkshire": {
    key: "south-yorkshire",
    name: "South Yorkshire Police",
    reportUrl: "https://www.southyorks.police.uk/ro/report/ocr/af/how-to-report-a-crime/",
  },
}
export const ACTION_FRAUD = { name: "Action Fraud (national fraud reporting)", url: "https://www.actionfraud.police.uk/" }
export const SINGLE_ONLINE_HOME_NOTE =
  "Both forces use the national Single Online Home reporting platform (same /ro/report/ocr/af/how-to-report-a-crime/ path). Fraud can also be reported to Action Fraud."

const SITE_POLICE: Record<string, { force: PoliceForce["key"]; incident: string; town: string }> = {
  soresby: { force: "derbyshire", incident: "LTZ Soresby, Soresby Street, Chesterfield", town: "Chesterfield" },
  cavendish: { force: "derbyshire", incident: "F.AF Cavendish, Chesterfield", town: "Chesterfield" },
  woodseats: { force: "south-yorkshire", incident: "LTZ Woodseats, Woodseats, Sheffield", town: "Sheffield" },
}

/** Site → force. Matches on the site's location or name (Soresby / Cavendish / Woodseats). */
export function policeRoutingForSite(site: { name: string; location?: string | null } | null): {
  force: PoliceForce | null
  incidentAddress: string
  gaps: string[]
} {
  const hay = `${site?.location ?? ""} ${site?.name ?? ""}`.toLowerCase()
  const key = Object.keys(SITE_POLICE).find((k) => hay.includes(k))
  if (!key)
    return {
      force: null,
      incidentAddress: site?.name ?? "Site not recorded",
      gaps: [`No police force is mapped for ${site?.name ?? "this person's site"} — confirm the force for the incident address before submitting.`],
    }
  const m = SITE_POLICE[key]
  return {
    force: FORCES[m.force],
    incidentAddress: m.incident,
    gaps: ["Full street address and postcode of the incident site are not recorded in the app — add them on the report."],
  }
}

// ---- Contract terms → late charge -------------------------------------------------

export type InterestTerms =
  | { basis: "annual-over-base"; percent: number; baseRateLabel: string; baseRatePercent: number; afterDays: number }
  | { basis: "fixed-percent"; percent: number }

export type ContractTerms = {
  id: number | null
  effectiveFrom: string
  noticePeriodDays: number | null
  terminationClause: string | null
  immediateTerminationUnpaidFees: boolean
  interest: InterestTerms | null
  deductionsClause: string | null
  sourceNote: string
  recordedByName: string
}

export type ChargeResult = {
  pence: number
  basis: "contract" | "app-default"
  label: string
  workings: string
}

const DAY = 86_400_000
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

/**
 * The person's recorded contract terms win; the app default (10% of the amount
 * owing) is only used when no late-charge terms are recorded. Always labelled.
 */
export function chargeFor(amountOwingPence: number, terms: ContractTerms | null, dueFrom: string, asOf: string): ChargeResult {
  const t = terms?.interest
  if (t?.basis === "annual-over-base") {
    const rate = t.percent + t.baseRatePercent
    const start = addDays(dueFrom, t.afterDays)
    const days = Math.max(0, daysBetween(start, asOf))
    const pence = Math.round((amountOwingPence * rate * days) / (100 * 365))
    return {
      pence,
      basis: "contract",
      label: `${t.percent}% a year over ${t.baseRateLabel} after ${t.afterDays} days — person's contract terms`,
      workings: `${fmtPence(amountOwingPence)} × ${rate}% (${t.percent}% + ${t.baseRatePercent}% ${t.baseRateLabel} as recorded) × ${days}/365 days (from ${start} to ${asOf})`,
    }
  }
  if (t?.basis === "fixed-percent") {
    return {
      pence: Math.round((amountOwingPence * t.percent) / 100),
      basis: "contract",
      label: `${t.percent}% of amount owing — person's contract terms`,
      workings: `${fmtPence(amountOwingPence)} × ${t.percent}%`,
    }
  }
  return {
    pence: Math.round((amountOwingPence * LATE_CHARGE_PERCENT) / 100),
    basis: "app-default",
    label: `${LATE_CHARGE_COPY} — app default (no contract late-charge terms recorded)`,
    workings: `${fmtPence(amountOwingPence)} × ${LATE_CHARGE_PERCENT}%`,
  }
}

const num = (raw: unknown): number | null => {
  const s = typeof raw === "string" ? raw.trim() : ""
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}
const text = (raw: unknown, max: number) => {
  const s = typeof raw === "string" ? raw.trim() : ""
  return s ? s.slice(0, max) : null
}

export type ContractTermsInput = Omit<ContractTerms, "id" | "recordedByName">

export function validateContractTerms(raw: Record<string, unknown>, today: string): { ok: true; value: ContractTermsInput } | { ok: false; error: string } {
  const effectiveFrom = typeof raw.effectiveFrom === "string" ? raw.effectiveFrom.trim() : ""
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) return { ok: false, error: "Enter the date these contract terms apply from." }
  if (effectiveFrom > today) return { ok: false, error: "Contract terms can't start in the future." }
  const notice = num(raw.noticePeriodDays)
  if (notice !== null && (!Number.isInteger(notice) || notice < 0 || notice > 365)) return { ok: false, error: "Notice period must be 0–365 days." }
  const basis = raw.interestBasis
  let interest: InterestTerms | null = null
  if (basis === "annual-over-base" || basis === "fixed-percent") {
    const percent = num(raw.interestPercent)
    if (percent === null || Number.isNaN(percent) || percent < 0 || percent > 100) return { ok: false, error: "Enter the contract's late-charge percentage." }
    if (basis === "fixed-percent") interest = { basis, percent }
    else {
      const baseRateLabel = text(raw.baseRateLabel, 80)
      const baseRatePercent = num(raw.baseRatePercent)
      const afterDays = num(raw.interestAfterDays)
      if (!baseRateLabel) return { ok: false, error: "Name the base rate (e.g. Lloyds Bank base rate)." }
      if (baseRatePercent === null || Number.isNaN(baseRatePercent) || baseRatePercent < 0 || baseRatePercent > 100)
        return { ok: false, error: "Enter the base rate percentage in force." }
      if (afterDays === null || !Number.isInteger(afterDays) || afterDays < 0 || afterDays > 365)
        return { ok: false, error: "Enter how many days after the due date interest starts." }
      interest = { basis, percent, baseRateLabel, baseRatePercent, afterDays }
    }
  } else if (basis !== "" && basis != null && basis !== "none") return { ok: false, error: "Choose the late-charge basis." }
  const sourceNote = text(raw.sourceNote, 500)
  if (!sourceNote || sourceNote.length < 5) return { ok: false, error: "Say where these terms come from (e.g. signed contract, clause numbers)." }
  return {
    ok: true,
    value: {
      effectiveFrom,
      noticePeriodDays: notice,
      terminationClause: text(raw.terminationClause, 2000),
      immediateTerminationUnpaidFees: raw.immediateTerminationUnpaidFees === "on" || raw.immediateTerminationUnpaidFees === true,
      interest,
      deductionsClause: text(raw.deductionsClause, 2000),
      sourceNote,
    },
  }
}

/** The terms in force on a date: latest effectiveFrom ≤ date (then latest recorded). */
export function termsInForce<T extends { effectiveFrom: string; id: number | null }>(rows: readonly T[], asOf: string): T | null {
  return (
    [...rows]
      .filter((r) => r.effectiveFrom <= asOf)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || (b.id ?? 0) - (a.id ?? 0))[0] ?? null
  )
}

// ---- Final pay (employed) ---------------------------------------------------------

/** Statutory minimum notice from employer (ERA 1996 s86): 1 week after 1 month, 1 week per complete year from 2 years, max 12. */
export function statutoryNoticeWeeks(employedFrom: string | null, terminationDate: string): number | null {
  if (!employedFrom) return null
  const days = daysBetween(employedFrom, terminationDate)
  if (days < 30) return 0
  const s = new Date(`${employedFrom}T00:00:00Z`)
  const t = new Date(`${terminationDate}T00:00:00Z`)
  let years = t.getUTCFullYear() - s.getUTCFullYear()
  if (t.getUTCMonth() < s.getUTCMonth() || (t.getUTCMonth() === s.getUTCMonth() && t.getUTCDate() < s.getUTCDate())) years--
  return years < 2 ? 1 : Math.min(12, years)
}

export type FinalPayInput = {
  terminationDate: string
  employedFrom: string | null
  hourlyRatePence: number | null
  contractedWeeklyHours: number | null
  /** Priced wage records still owed (SSP is priced inside these by the wage engine). */
  wagesOwed: { weekEnding: string; owedPence: number }[]
  holidayRemainingHours: number | null
  holidayRatePence: number | null
  openSickness: boolean
  terms: ContractTerms | null
  breachBalancePence: number
}

export type PayLine = { label: string; pence: number | null; kind: "pay" | "deduction" | "info"; note?: string }

export function finalPayCalc(i: FinalPayInput): {
  lines: PayLine[]
  totalPence: number
  noticeWeeks: number | null
  noticeBasis: string
  gaps: string[]
} {
  const lines: PayLine[] = []
  const gaps: string[] = []
  const owed = i.wagesOwed.filter((w) => w.weekEnding <= addDays(i.terminationDate, 6))
  for (const w of owed) lines.push({ label: `Wages owed, week ending ${w.weekEnding}`, pence: w.owedPence, kind: "pay", note: "Priced wage record (includes any SSP priced for that week)" })
  if (!owed.length) lines.push({ label: "Wages owed to termination date", pence: 0, kind: "pay", note: "No priced wage record is still owed. Confirm hours for any week not yet entered." })

  const holRate = i.holidayRatePence ?? i.hourlyRatePence
  if (i.holidayRemainingHours == null) gaps.push("Holiday balance could not be calculated — check contracted hours and start date.")
  else if (i.holidayRemainingHours > 0) {
    if (holRate == null) gaps.push("No hourly rate recorded — holiday pay can't be priced.")
    lines.push({
      label: `Accrued untaken holiday (${i.holidayRemainingHours.toFixed(2)}h)`,
      pence: holRate == null ? null : Math.round(i.holidayRemainingHours * holRate),
      kind: "pay",
      note: `App holiday rules (5.6 weeks pro rata, accrued to ${i.terminationDate})${i.holidayRatePence == null ? " at the current hourly rate" : " at the holiday pay rate"}`,
    })
  } else if (i.holidayRemainingHours < 0)
    lines.push({ label: `Holiday taken in excess of accrual (${(-i.holidayRemainingHours).toFixed(2)}h)`, pence: null, kind: "info", note: "Recovered only if the contract allows it — not deducted here." })

  let noticeWeeks: number | null
  let noticeBasis: string
  if (i.terms?.noticePeriodDays != null) {
    noticeWeeks = i.terms.noticePeriodDays / 7
    noticeBasis = `Contract terms held: ${i.terms.noticePeriodDays} days`
  } else {
    noticeWeeks = statutoryNoticeWeeks(i.employedFrom, i.terminationDate)
    noticeBasis = noticeWeeks == null ? "Unknown — no start date recorded" : `Statutory minimum (no contract notice recorded): ${noticeWeeks} week(s)`
    if (noticeWeeks == null) gaps.push("No employment start date — notice can't be worked out.")
  }
  const weekly = i.hourlyRatePence != null && i.contractedWeeklyHours != null ? Math.round(i.hourlyRatePence * i.contractedWeeklyHours) : null
  if (weekly == null) gaps.push("Hourly rate or contracted hours not recorded — notice pay can't be priced.")
  if (noticeWeeks != null)
    lines.push({
      label: `Notice pay in lieu (${Number(noticeWeeks.toFixed(2))} week(s))`,
      pence: weekly == null ? null : Math.round(weekly * noticeWeeks),
      kind: "pay",
      note: `${noticeBasis}. HR decide whether notice is worked or paid in lieu.`,
    })

  if (i.openSickness) lines.push({ label: "SSP", pence: null, kind: "info", note: "There is an open sickness absence — price any SSP up to the termination date in the wage record before paying." })
  else lines.push({ label: "SSP", pence: 0, kind: "info", note: "No open sickness absence; any SSP already priced is inside the wage records above." })

  if (i.breachBalancePence > 0) {
    if (i.terms?.deductionsClause)
      lines.push({ label: "Deduction: breach balance owed", pence: -i.breachBalancePence, kind: "deduction", note: `Contract deductions clause held: ${i.terms.deductionsClause}` })
    else
      lines.push({
        label: "Deduction: breach balance owed",
        pence: 0,
        kind: "deduction",
        note: `Not deducted (${fmtPence(i.breachBalancePence)} owed): no deductions clause is recorded, and deducting without written authority risks an unlawful deduction claim.`,
      })
  }
  const totalPence = lines.reduce((n, l) => n + (l.kind !== "info" && l.pence != null ? l.pence : 0), 0)
  return { lines, totalPence, noticeWeeks, noticeBasis, gaps }
}

// ---- Documents --------------------------------------------------------------------

export const NO_SUBMIT_STATEMENT =
  "The app does not submit anything to any police force or Action Fraud. Submitting the report is a human act by the action owners (Luke and Cosmin) using this pack. The app only tracks it."
export const NO_SEND_STATEMENT =
  "The app does not send this. HR send it themselves and record it in the app."
export const ESCALATION_COPY = "Escalation goes to Cosmin (COO) only — never Martin."
export const BUSINESS = { name: "Less Than Zero Barbers (LTZ)", addressNote: "Registered business name and address are not recorded in the app — add them on the report." }

export type Reporter = { name: string; email: string; role: string }
export type PackPerson = {
  barberId: number
  name: string
  role: string | null
  siteName: string | null
  homeAddress: string | null
  phone: string | null
  dateOfBirth: string | null
}
export type PackAmounts = {
  relatesTo: BreachRelatesTo
  periodLabel: string
  weekEnding: string | null
  amountOwingPence: number
  chargePence: number
  chargeLabel: string
  paidPence: number
  balancePence: number
}
export type PackRecord = { label: string; detail: string }

export type PolicePack = {
  kind: "police"
  ref: string
  generatedOn: string
  person: PackPerson
  force: PoliceForce | null
  actionFraud: typeof ACTION_FRAUD
  incidentAddress: string
  business: typeof BUSINESS
  reporters: Reporter[]
  amounts: PackAmounts
  records: PackRecord[]
  evidence: string[]
  bankEvidence: string | null
  gaps: string[]
  statement: string
}

export function buildPolicePack(i: {
  ref: string
  generatedOn: string
  person: PackPerson
  site: { name: string; location?: string | null } | null
  reporters: Reporter[]
  amounts: PackAmounts
  records: PackRecord[]
  reason: string
  bankEvidence: string | null
}): PolicePack {
  const routing = policeRoutingForSite(i.site)
  const gaps = [...routing.gaps, BUSINESS.addressNote]
  if (!i.bankEvidence) gaps.push("No bank evidence references are recorded on the breach — add statement references before submitting.")
  if (!i.person.homeAddress) gaps.push("The person's home address is not recorded.")
  if (!i.reporters.length) gaps.push("No reporter (HR action owner) could be found.")
  return {
    kind: "police",
    ref: i.ref,
    generatedOn: i.generatedOn,
    person: i.person,
    force: routing.force,
    actionFraud: ACTION_FRAUD,
    incidentAddress: routing.incidentAddress,
    business: BUSINESS,
    reporters: i.reporters,
    amounts: i.amounts,
    records: i.records,
    evidence: [
      `Breach of contract notice ${i.ref} and its audit trail (app)`,
      `Reason / evidence recorded on the breach: ${i.reason}`,
      ...i.records.map((r) => `${r.label}: ${r.detail}`),
      ...(i.bankEvidence ? [`Bank evidence references: ${i.bankEvidence}`] : []),
    ],
    bankEvidence: i.bankEvidence,
    gaps,
    statement: NO_SUBMIT_STATEMENT,
  }
}

const money = (a: PackAmounts) => [
  `Relates to: ${a.relatesTo === "rtb" ? "RTB (house rent)" : "Pay"} — ${a.periodLabel}${a.weekEnding ? ` (week ending ${a.weekEnding})` : ""}`,
  `Amount owing: ${fmtPence(a.amountOwingPence)}`,
  `Late charge (${a.chargeLabel}): ${fmtPence(a.chargePence)}`,
  `Paid so far: ${fmtPence(a.paidPence)}`,
  `Balance outstanding: ${fmtPence(a.balancePence)}`,
]

export function policePackText(p: PolicePack): string {
  return [
    `POLICE / ACTION FRAUD REPORT PACK — ${p.ref}`,
    `Prepared in the LTZ app on ${p.generatedOn}. ${p.statement}`,
    ``,
    `WHERE TO REPORT`,
    p.force ? `${p.force.name}: ${p.force.reportUrl}` : `Police force: NOT MAPPED — confirm before submitting`,
    `${p.actionFraud.name}: ${p.actionFraud.url}`,
    SINGLE_ONLINE_HOME_NOTE,
    ``,
    `PERSON`,
    `Name: ${p.person.name}`,
    `Role / site: ${p.person.role ?? "not recorded"} — ${p.person.siteName ?? "no site"}`,
    `Home address: ${p.person.homeAddress ?? "not recorded"}`,
    `Phone: ${p.person.phone ?? "not recorded"}`,
    `Date of birth: ${p.person.dateOfBirth ?? "not recorded"}`,
    ``,
    `INCIDENT`,
    `Address: ${p.incidentAddress}`,
    ...money(p.amounts),
    ``,
    `EVIDENCE`,
    ...p.evidence.map((e) => `- ${e}`),
    ``,
    `REPORTER (action owners, HR)`,
    ...p.reporters.map((r) => `- ${r.name} (${r.role}) — ${r.email}`),
    ``,
    `BUSINESS`,
    p.business.name,
    p.business.addressNote,
    ``,
    `COMPLETE BEFORE SUBMITTING`,
    ...(p.gaps.length ? p.gaps.map((g) => `- ${g}`) : ["- Nothing outstanding"]),
  ].join("\n")
}

export function finalPayText(i: { ref: string; personName: string; terminationDate: string; calc: ReturnType<typeof finalPayCalc> }): string {
  return [
    `TERMINATION RECORD AND FINAL PAY — ${i.personName}`,
    `Breach reference: ${i.ref}`,
    `Termination date: ${i.terminationDate}`,
    `Notice: ${i.calc.noticeBasis}`,
    ``,
    `FINAL PAY (itemised, from app data)`,
    ...i.calc.lines.map((l) => `- ${l.label}: ${l.pence == null ? "not priced" : fmtPence(l.pence)}${l.note ? ` — ${l.note}` : ""}`),
    `Total final pay: ${fmtPence(i.calc.totalPence)}`,
    ``,
    `CHECK BEFORE PAYING`,
    ...(i.calc.gaps.length ? i.calc.gaps.map((g) => `- ${g}`) : ["- Nothing outstanding"]),
  ].join("\n")
}

export const PAYROLL_EMAIL = "payroll.oldham@taxassist.co.uk"

export function p45RequestText(i: { personName: string; terminationDate: string; ref: string; finalPayPence: number; senderNames: string[] }): string {
  return [
    `To: ${PAYROLL_EMAIL}`,
    `Subject: Leaver — P45 request for ${i.personName}`,
    ``,
    `Hello,`,
    ``,
    `Please process ${i.personName} as a leaver with a leaving date of ${i.terminationDate} and issue their P45.`,
    `Final pay for the last period is ${fmtPence(i.finalPayPence)} gross (itemised breakdown held by HR, reference ${i.ref}).`,
    ``,
    `Kind regards,`,
    i.senderNames.join(" and ") || "HR",
    `Less Than Zero Barbers`,
    ``,
    `[Draft prepared in the LTZ app. ${NO_SEND_STATEMENT}]`,
  ].join("\n")
}

export function selfEmployedNoticeText(i: {
  ref: string
  personName: string
  noticeDate: string
  terms: ContractTerms | null
  amounts: PackAmounts
  charge: ChargeResult
  issuerNames: string[]
}): { text: string; terminationDate: string | null; paymentDue: string; gaps: string[] } {
  const gaps: string[] = []
  const paymentDue = addDays(i.noticeDate, 7)
  let effect: string
  let terminationDate: string | null
  if (i.terms?.immediateTerminationUnpaidFees) {
    terminationDate = i.noticeDate
    effect = `Under the terms of your contract, which allow immediate termination where fees are unpaid${i.terms.terminationClause ? ` (${i.terms.terminationClause})` : ""}, your contract is terminated with immediate effect from ${i.noticeDate}.`
  } else if (i.terms?.noticePeriodDays != null) {
    terminationDate = addDays(i.noticeDate, i.terms.noticePeriodDays)
    effect = `Under the termination terms of your contract${i.terms.terminationClause ? ` (${i.terms.terminationClause})` : ""}, we give you ${i.terms.noticePeriodDays} days' notice. Your contract ends on ${terminationDate}.`
  } else {
    terminationDate = null
    effect = `[HR TO COMPLETE: no termination clause or notice period is recorded for this person. Record their contract terms before issuing.]`
    gaps.push("No termination clause or notice period recorded — record the contract terms before issuing.")
  }
  if (i.charge.basis === "app-default") gaps.push("No late-charge terms recorded for this person — the app default (10% of amount owing) is used and labelled.")
  const text = [
    `TERMINATION OF CONTRACT NOTICE`,
    `Reference: ${i.ref}`,
    `Date of notice: ${i.noticeDate}`,
    `To: ${i.personName}`,
    `From: Less Than Zero Barbers`,
    ``,
    `You have not paid fees due under your contract with us. This is a breach of contract.`,
    effect,
    ``,
    `STATEMENT OF MONIES OUTSTANDING`,
    ...money(i.amounts),
    `Late charge basis: ${i.charge.label} (${i.charge.basis === "contract" ? "per your contract terms" : "app default — no contract terms recorded"})`,
    `Late charge workings: ${i.charge.workings}`,
    ``,
    `Payment of ${fmtPence(i.amounts.balancePence)} is required within 7 days of the date of this notice, by ${paymentDue}.`,
    ``,
    `Issued by: ${i.issuerNames.join(" and ") || "HR"}, Less Than Zero Barbers`,
    ``,
    `[Draft prepared in the LTZ app. ${NO_SEND_STATEMENT}]`,
  ].join("\n")
  return { text, terminationDate, paymentDue, gaps }
}

// ---- Owned actions ----------------------------------------------------------------

export type ActionSpec = { key: string; title: string; description: string; dueDate: string; checklist: string[] }

export const ROUTE_ACTION_DAYS = 7

export function routeActions(route: RouteKind, i: { ref: string; personName: string; placedOn: string; barberId: number; forceName: string | null }): ActionSpec[] {
  const due = addDays(i.placedOn, ROUTE_ACTION_DAYS)
  const where = `People → ${i.personName} → Breach of contract (/people/${i.barberId}#breach)`
  const tail = [`Owners: Luke (HR) + Cosmin (COO). ${ESCALATION_COPY}`, "No email has been sent by the app."]
  if (route === "police")
    return [
      {
        key: `breach-route:${i.ref}:police`,
        title: `Review and submit police/Action Fraud report for ${i.personName}`,
        dueDate: due,
        description: [
          `Breach ${i.ref} was flagged as fraudulent payments. The report pack is ready in the app: ${where}.`,
          NO_SUBMIT_STATEMENT,
          `Report to ${i.forceName ?? "the police force for the site (not mapped — confirm)"} via its Single Online Home page, or to Action Fraud.`,
          "When you have submitted it, mark it Submitted, then record the crime / Action Fraud reference number. The reference is written back to the breach and to this action.",
          ...tail,
        ].join("\n\n"),
        checklist: [
          "Review the report pack in the app and complete the gaps it lists",
          "Submit the report yourself (Single Online Home or Action Fraud) — the app never submits",
          "Mark the report as Submitted in the app",
          "Record the crime / Action Fraud reference number in the app",
        ],
      },
    ]
  if (route === "termination-employed")
    return [
      {
        key: `breach-route:${i.ref}:termination`,
        title: `Confirm termination and final pay for ${i.personName}`,
        dueDate: due,
        description: [
          `Breach ${i.ref} (non-fraud) — ${i.personName} is employed. A termination record and itemised final pay have been drafted from app data: ${where}.`,
          "Check the final pay lines and the gaps listed, then record the issue in the app with the termination date.",
          ...tail,
        ].join("\n\n"),
        checklist: ["Check the itemised final pay and complete the gaps", "Confirm the termination date", "Record the termination as issued in the app"],
      },
      {
        key: `breach-route:${i.ref}:p45`,
        title: `Send P45 request to payroll for ${i.personName}`,
        dueDate: due,
        description: [
          `A P45 request to payroll (${PAYROLL_EMAIL}) is drafted in the app: ${where}.`,
          NO_SEND_STATEMENT,
          ...tail,
        ].join("\n\n"),
        checklist: ["Send the drafted P45 request to payroll yourself", "Record it as issued in the app"],
      },
    ]
  return [
    {
      key: `breach-route:${i.ref}:termination`,
      title: `Issue termination of contract notice and statement of monies to ${i.personName}`,
      dueDate: due,
      description: [
        `Breach ${i.ref} (non-fraud) — ${i.personName} is self-employed. A termination of contract notice and a statement of monies outstanding (payment within 7 days of the notice date) are drafted from their recorded contract terms: ${where}.`,
        NO_SEND_STATEMENT,
        ...tail,
      ].join("\n\n"),
      checklist: ["Check the notice and statement, and complete any gaps", "Issue the notice to the person yourself", "Record the notice as issued in the app (with the notice date)"],
    },
  ]
}
