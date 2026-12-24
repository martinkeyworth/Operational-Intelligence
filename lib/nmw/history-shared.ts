/**
 * Historical employment / apprenticeship periods — pure, client-safe.
 *
 * Some people who must be in the HMRC extract were employed or apprentices
 * before the app existed. Their periods are recorded here as stated, with every
 * missing input named as a gap for HR to complete from accountant / payroll
 * records. Nothing is estimated.
 *
 * The apprentice population is NOT a fixed name list: `apprenticePopulation`
 * includes anyone whose record shows an apprenticeship (flag, start date, audit
 * history or a stated period). It may still be incomplete until HR's payroll
 * check closes — the definitive list sits in payroll history.
 */

import { ZERO_HEADROOM_PER_HOUR, tableOn } from "@/lib/nmw/nmw-shared"
import { NMW_MIN_YEARS, subtractCalendar } from "@/lib/retention-shared"
import { PAYROLL_SOURCE, fmtPayrollDate, payrollFor, payrollSummary, type PayrollSpell } from "@/lib/nmw/payroll-overrides-shared"

/** "self-employed" and "officer" periods are recorded for context; NMW does not apply. */
/** "apprentice-or-employed": on Martin's list, but which of the two was not stated. */
/** "not-recorded": a stretch between two stated periods that neither the statement nor the record covers. */
export type PeriodKind =
  | "employed"
  | "apprentice"
  | "apprentice-or-employed"
  | "self-employed"
  | "officer"
  | "not-recorded"

export type PeriodStatus = "current" | "closed" | "unknown"

export type EmploymentPeriod = {
  key: string
  /** Live barbers row, or null when the person has no record in the app. */
  barberId: number | null
  personName: string
  kind: PeriodKind
  role: string
  /** Exact dates when evidenced; otherwise null with the stated month/year kept. */
  periodFrom: string | null
  periodTo: string | null
  fromYear: number | null
  toYear: number | null
  /** "YYYY-MM" when only the month is stated. */
  fromMonth: string | null
  toMonth: string | null
  status: PeriodStatus
  datesEvidenced: boolean
  source: string
  statedOn: string
  note?: string
  /** LTZ Barbers Ltd payroll spell (Martin ruling 24 Dec 2026: payroll overrides earlier statements). */
  payroll?: PayrollSpell
}

export function nmwApplies(kind: PeriodKind): boolean {
  return kind === "employed" || kind === "apprentice" || kind === "apprentice-or-employed"
}

const CORRECTED = "Stated by Martin Wallis-Keyworth (CEO), 23 Dec 2026 (correction)"
const LISTED = "Apprentice/employed list from Martin Wallis-Keyworth (CEO), 23 Dec 2026"
const MARTIN_STATEMENT = "Martin statement 23 Dec 2026"
const EVIDENCED = "Martin Wallis-Keyworth (CEO), 23 Dec 2026, from LTZ Barbers Ltd payslip screenshots (Aug 2022)"

const base = {
  periodFrom: null,
  periodTo: null,
  fromYear: null,
  toYear: null,
  fromMonth: null,
  toMonth: null,
  datesEvidenced: false,
  statedOn: "2026-12-23",
} as const

export const STATED_PERIODS: EmploymentPeriod[] = [
  {
    ...base,
    key: "luke-apprentice",
    barberId: 4,
    personName: "Luke Dilly",
    kind: "apprentice",
    role: "Apprentice Barber",
    periodFrom: "2019-10-29",
    periodTo: "2022-06-03",
    fromYear: 2019,
    toYear: 2022,
    status: "closed",
    datesEvidenced: true,
    source: `${MARTIN_STATEMENT}; start from LTZ email 31 Oct 2019; ${PAYROLL_SOURCE}`,
    note: "Apprentice/employed from 29 Oct 2019 (start rate £3.90/hr, the April 2019 apprentice rate) to 3 Jun 2022, then self-employed. Payroll: apprentice-rate pay £180.38/week (£4.81 × 37.5h) continues to 10 Jun 2022 (pay in arrears). One one-off payroll payment of £323.23 in Jun–Dec 2022 was holiday pay (Martin, 24 Dec 2026). Only the part from the start of the six-year window is checked.",
    payroll: payrollFor("luke-dilly"),
  },
  {
    ...base,
    key: "luke-self-employed",
    barberId: 4,
    personName: "Luke Dilly",
    kind: "self-employed",
    role: "Self-employed barber",
    periodFrom: "2022-06-04",
    fromYear: 2022,
    status: "current",
    datesEvidenced: true,
    source: MARTIN_STATEMENT,
    note: "Self-employed from 4 Jun 2022. NMW does not apply to this period.",
  },
  {
    ...base,
    key: "ravi-apprentice",
    barberId: 3,
    personName: "Ravi Bhachoo",
    kind: "apprentice",
    role: "Apprentice barber",
    fromYear: 2021,
    fromMonth: "2021-04",
    toYear: 2022,
    toMonth: "2022-09",
    status: "closed",
    source: PAYROLL_SOURCE,
    note: "Apprentice on payroll from 23 Apr 2021 (first payment £161.25/week = £4.30 × 37.5h) to ~30 Sep 2022 (uncertain; last payment £180.38/week = £4.81 × 37.5h). Date the rate rose to £4.81 not established. Then self-employed. NMW record covers this period only.",
    payroll: payrollFor("ravi-bhachoo"),
  },
  {
    ...base,
    key: "ravi-self-employed",
    barberId: 3,
    personName: "Ravi Bhachoo",
    kind: "self-employed",
    role: "Self-employed barber",
    status: "current",
    source: CORRECTED,
    note: "Moved to self-employed after the apprenticeship. NMW does not apply to this period.",
  },
  {
    ...base,
    key: "tom-woods-apprentice",
    barberId: 29,
    personName: "Tom Wood",
    kind: "apprentice",
    role: "Apprentice barber",
    fromYear: 2023,
    fromMonth: "2023-07",
    toYear: 2024,
    status: "closed",
    source: PAYROLL_SOURCE,
    note: "Historical record in the app (inactive, no login, LTZ Soresby). Payroll: first paid 28 Jul 2023; last paid spring 2024 (only 4 payments in 2024-25; exact last date uncertain — flagged for HR). Earlier statement spelt the surname \"Woods\".",
    payroll: payrollFor("tom-wood"),
  },
  {
    ...base,
    key: "martin-listed",
    barberId: 14,
    personName: "Martin Wallis-Keyworth",
    kind: "employed",
    role: "On monthly payroll",
    fromYear: 2017,
    status: "current",
    source: `${LISTED}; ${PAYROLL_SOURCE}`,
    note: "Listed by Martin as 2017 to date. Payroll: on LTZ Barbers Ltd monthly payroll throughout all six years (2020-21 to 2025-26).",
    payroll: payrollFor("martin-wallis-keyworth"),
  },
  {
    ...base,
    key: "brodie-best-listed",
    barberId: 30,
    personName: "Brodie Best",
    kind: "apprentice",
    role: "Apprentice barber",
    periodFrom: "2017-09-16",
    periodTo: "2018-03-04",
    fromYear: 2017,
    toYear: 2018,
    status: "closed",
    datesEvidenced: true,
    source: MARTIN_STATEMENT,
    note: "Apprentice barber 16 Sep 2017 to 4 Mar 2018. Historical record in the app (inactive, no login, LTZ Soresby).",
  },
  {
    ...base,
    key: "archie-listed",
    barberId: 31,
    personName: "Archie Barnes",
    kind: "apprentice-or-employed",
    role: "Not stated",
    periodTo: "2023-01-11",
    fromYear: 2022,
    fromMonth: "2022-09",
    toYear: 2023,
    status: "closed",
    source: `${MARTIN_STATEMENT}; ${PAYROLL_SOURCE}`,
    note: "Payroll: first paid 9 Sep 2022, last paid ~13 Jan 2023 (uncertain). Left 11 Jan 2023 stands (consistent with payroll). Employment type (apprentice or employed) still unknown and flagged for HR. Historical record in the app (inactive, no login, LTZ Soresby).",
    payroll: payrollFor("archie-barnes"),
  },
  {
    ...base,
    key: "rowan-stancer-apprentice",
    barberId: null,
    personName: "Rowan Stancer",
    kind: "apprentice",
    role: "Apprentice – Chesterfield",
    periodFrom: "2021-04-26",
    fromYear: 2021,
    fromMonth: "2021-04",
    status: "closed",
    datesEvidenced: true,
    source: `Exact start date from Martin statement 23 Dec 2026; ${PAYROLL_SOURCE}`,
    note: "Started 26 Apr 2021 (exact date stated by Martin 23 Dec 2026 — stands). First LTZ pay 30 Apr 2021 (payroll). The 28 May 2021 payslip was his fifth LTZ payslip, not his first. End date unknown — take it from the accountants' extract. Historical record in the app (inactive, no login, LTZ Soresby / Chesterfield). A \"Rowan Stancer\" is also a 21 Dec 2026 recruitment crawl candidate; possibly the same person, not merged.",
    payroll: payrollFor("rowan-stancer"),
  },
  {
    ...base,
    key: "morgan-herring-listed",
    barberId: null,
    personName: "Morgan Herring",
    kind: "apprentice",
    role: "To be confirmed (understood to be a former apprentice)",
    fromYear: 2021,
    toYear: 2021,
    fromMonth: "2021-08",
    toMonth: "2021-08",
    status: "closed",
    source: `${MARTIN_STATEMENT}; ${PAYROLL_SOURCE}`,
    note: "Payroll: a single week's pay, week of 13 Aug 2021, £141.90 (hours not on payroll as read). Role to be confirmed. Historical record in the app (inactive, no login; held under LTZ Soresby until the site is confirmed).",
    payroll: payrollFor("morgan-herring"),
  },
  {
    ...base,
    key: "james-collins-listed",
    barberId: null,
    personName: "James Collins",
    kind: "apprentice-or-employed",
    role: "Not stated",
    periodTo: "2021-12-30",
    fromYear: 2021,
    fromMonth: "2021-11",
    toYear: 2021,
    status: "closed",
    source: `${MARTIN_STATEMENT}; ${PAYROLL_SOURCE}`,
    note: "Payroll: first paid 26 Nov 2021, last paid 14 Jan 2022, £161.25/week. Left 30 Dec 2021 stands (final pay in arrears). Role and site unknown — flagged for HR. Historical record in the app (inactive, no login; held under LTZ Soresby until the site is confirmed).",
    payroll: payrollFor("james-collins"),
  },
  {
    ...base,
    key: "david-adrian-employed",
    barberId: null,
    personName: "David Adrian",
    kind: "employed",
    role: "Senior barber – Sheffield (shop since closed)",
    fromYear: 2021,
    fromMonth: "2021-08",
    toYear: 2022,
    toMonth: "2022-04",
    status: "closed",
    source: `${MARTIN_STATEMENT}; ${PAYROLL_SOURCE}`,
    note: "Payroll: employed, first paid 20 Aug 2021, last paid 1 Apr 2022. Senior barber at the Sheffield shop, which has since closed (no site in the app). Historical record in the app (inactive, no login; held under LTZ Soresby because the closed shop has no site row).",
    payroll: payrollFor("david-adrian"),
  },
  {
    ...base,
    key: "james-ingram-listed",
    barberId: null,
    personName: "James Ingram",
    kind: "apprentice-or-employed",
    role: "Not stated",
    periodTo: "2022-06-19",
    fromYear: 2021,
    fromMonth: "2021-04",
    toYear: 2022,
    status: "closed",
    source: `${MARTIN_STATEMENT}; ${PAYROLL_SOURCE}`,
    note: "Payroll: first paid 30 Apr 2021, last paid ~24 Jun 2022 (uncertain). Left 19 Jun 2022 stands (consistent with payroll). Payroll spells the surname \"Ingman\" in 2021-22 and \"Ingram\" in 2022-23. Role and site unknown — flagged for HR. Historical record in the app (inactive, no login; held under LTZ Soresby until the site is confirmed).",
    payroll: payrollFor("james-ingram"),
  },
  {
    ...base,
    key: "leighton-listed",
    barberId: 21,
    personName: "Leighton Beaumont Linnett",
    kind: "apprentice",
    role: "Apprentice barber",
    fromYear: 2026,
    toYear: 2026,
    fromMonth: "2026-03",
    toMonth: "2026-03",
    status: "closed",
    source: `${LISTED}; ${PAYROLL_SOURCE}`,
    note: "Payroll: a single payment of £120.80 in Mar 2026 (week uncertain; matches the stored payslip of 27 Mar 2026).",
    payroll: payrollFor("leighton-beaumont-linnett"),
  },
  {
    ...base,
    key: "finlay-listed",
    barberId: 19,
    personName: "Finlay Wattam",
    kind: "apprentice",
    role: "Apprentice barber",
    fromYear: 2024,
    fromMonth: "2024-08",
    toYear: 2025,
    toMonth: "2025-03",
    status: "closed",
    source: `${LISTED}; ${PAYROLL_SOURCE}`,
    note: "Payroll: first paid 2 Aug 2024, last paid ~Mar 2025 (uncertain). Only the Jan–Mar 2025 payslips are held in the app.",
    payroll: payrollFor("finlay-wattam"),
  },
  {
    ...base,
    key: "jake-current",
    barberId: 17,
    personName: "Jake Wright",
    kind: "apprentice",
    role: "Apprentice barber",
    periodFrom: "2026-10-20",
    status: "current",
    datesEvidenced: true,
    source: "Luke Dilly (HR), confirmed 24 Dec 2026; listed by Martin 23 Dec 2026 as the current apprentice",
    note: "Start date confirmed by Luke Dilly (HR) on 24 Dec 2026: 20 Oct 2026, matching the first paid day on the wage records. Replaces the earlier recorded start of 26 Oct 2026 (kept in the audit trail as superseded).",
  },
  {
    ...base,
    key: "daniel-somerset-employed",
    barberId: 28,
    personName: "Daniel Somerset",
    kind: "employed",
    role: "Senior barber / manager (on payroll)",
    fromYear: 2020,
    fromMonth: "2020-07",
    toYear: 2022,
    toMonth: "2022-04",
    status: "closed",
    source: PAYROLL_SOURCE,
    note: "Employed. Payroll: first paid 10 Jul 2020, last paid 1 Apr 2022. Replaces the earlier April 2021 start and 2021–2024 span. Left the business (alumni). Employed period closed.",
    payroll: payrollFor("daniel-somerset"),
  },
  {
    ...base,
    key: "connor-breen-apprentice",
    barberId: 27,
    personName: "Connor Breen",
    kind: "apprentice",
    role: "Apprentice barber",
    fromYear: 2022,
    fromMonth: "2022-08",
    toYear: 2022,
    toMonth: "2022-12",
    status: "closed",
    source: `${EVIDENCED}; ${PAYROLL_SOURCE}`,
    note: "Historical record in the app (inactive, no login, LTZ Soresby). Payroll: first paid 12 Aug 2022, last paid ~9 Dec 2022 (uncertain), £180.38/week = £4.81 × 37.5h, the correct apprentice rate (replaces the earlier £4.30 reading). DOB and the other payslips are gaps.",
    payroll: payrollFor("connor-breen"),
  },
  {
    ...base,
    key: "cosmin-employed",
    barberId: 1,
    personName: "Cosmin Sustar",
    kind: "employed",
    role: "Senior barber / manager (on payroll)",
    periodTo: "2022-10-25",
    fromYear: 2020,
    fromMonth: "2020-07",
    toYear: 2022,
    status: "closed",
    source: `${PAYROLL_SOURCE}; end date ${MARTIN_STATEMENT}`,
    note: "Employed spell starts Jul 2020 (first paid 10 Jul 2020) and runs to 25 Oct 2022, then self-employed from 26 Oct 2022 (unchanged). Last payroll payment ~4 Nov 2022 (uncertain; pay in arrears). Replaces the earlier April 2021 start.",
    payroll: payrollFor("cosmin-sustar"),
  },
  {
    ...base,
    key: "cosmin-self-employed",
    barberId: 1,
    personName: "Cosmin Sustar",
    kind: "self-employed",
    role: "Self-employed barber",
    periodFrom: "2022-10-26",
    fromYear: 2022,
    status: "current",
    datesEvidenced: true,
    source: MARTIN_STATEMENT,
    note: "Self-employed from 26 Oct 2022. NMW does not apply to this period. COO from July 2025 is recorded separately.",
  },
  {
    ...base,
    key: "cosmin-coo",
    barberId: 1,
    personName: "Cosmin Sustar",
    kind: "officer",
    role: "COO",
    fromYear: 2025,
    fromMonth: "2025-07",
    status: "current",
    source: CORRECTED,
    note: "COO from July 2025. Not part of the NMW-checked period.",
  },
  {
    ...base,
    key: "bradley-allott-payroll",
    barberId: null,
    personName: "Bradley Allott",
    kind: "apprentice-or-employed",
    role: "To be identified",
    fromYear: 2021,
    toYear: 2021,
    fromMonth: "2021-08",
    toMonth: "2021-10",
    status: "closed",
    source: PAYROLL_SOURCE,
    statedOn: "2026-12-24",
    note: "On LTZ Barbers Ltd payroll Aug–Oct 2021: first paid 13 Aug 2021, last paid 29 Oct 2021 (~£3,386 total). Full name Bradley Allott (Martin, 24 Dec 2026). FLAGGED FOR HR to identify and complete (role, site, apprentice or employed, DOB). Basic record (external, inactive, no login, held under LTZ Soresby).",
    payroll: payrollFor("bradley-allott"),
  },
]

// ---------------------------------------------------------------------------
// Historical payslip evidence points (supplied outside the app)
// NI numbers on the source screenshots are deliberately NOT recorded here.
// ---------------------------------------------------------------------------

export type PayslipVersion = { label: string; rate: number; hours: number; gross: number }

export type PayslipEvidencePoint = {
  key: string
  periodKey: string
  barberId: number | null
  personName: string
  employer: string
  taxWeek: number
  payDate: string
  role: string
  /** Band the rate is checked against. "21plus" is the top rate, so a pass holds at any age. */
  checkBand: "apprentice" | "21plus"
  /** Rate the NMW check runs at (after any recorded correction). */
  rate: number
  hours: number
  gross: number
  net: number | null
  ytd: number | null
  /** Why the YTD figure is not LTZ pay alone (e.g. carried forward from a previous employer). */
  ytdNote?: string | null
  deductions: string | null
  /** Earlier payslip versions kept for audit; never used for the check. */
  versions: PayslipVersion[]
  correction: string | null
  source: string
}

const SCREENSHOTS = "Payslip screenshots supplied by Martin Wallis-Keyworth (CEO), 23 Dec 2026"

export const PAYSLIP_EVIDENCE: PayslipEvidencePoint[] = [
  {
    key: "rowan-2021-w8",
    periodKey: "rowan-stancer-apprentice",
    barberId: null,
    personName: "Rowan Stancer",
    employer: "LTZ",
    taxWeek: 8,
    payDate: "2021-05-28",
    role: "Apprentice – Chesterfield",
    checkBand: "apprentice",
    rate: 4.3,
    hours: 37.5,
    gross: 161.25,
    net: 161.25,
    ytd: 806.25,
    ytdNote:
      "Payroll (Martin ruling 24 Dec 2026: payroll overrides): this was Rowan's FIFTH LTZ payslip — first LTZ pay 30 Apr 2021 — so the YTD £806.25 (5 × £161.25) is LTZ's own payments. This replaces the 23 Dec 2026 note that it carried a previous employer's pay forward.",
    deductions: "None",
    versions: [],
    correction: null,
    source: `Payslip 28 May 2021 via Martin 23 Dec 2026; ${PAYROLL_SOURCE}`,
  },
  {
    key: "ravi-2021-w19",
    periodKey: "ravi-apprentice",
    barberId: 3,
    personName: "Ravi Bhachoo",
    employer: "LTZ",
    taxWeek: 19,
    payDate: "2021-08-13",
    role: "Apprentice – Sheffield",
    checkBand: "apprentice",
    rate: 4.3,
    hours: 37.5,
    gross: 161.25,
    net: 161.25,
    ytd: 2775.65,
    ytdNote:
      "Payroll confirms the first payment on 23 Apr 2021 (£161.25 = £4.30 × 37.5h), consistent with this YTD. Last payroll ~30 Sep 2022 (uncertain).",
    deductions: "None",
    versions: [],
    correction: null,
    source: "Payslip 13 Aug 2021 via Martin 23 Dec 2026 (LTZ email 10 Aug 2021)",
  },
  {
    key: "cosmin-2022-w19",
    periodKey: "cosmin-employed",
    barberId: 1,
    personName: "Cosmin Sustar",
    employer: "LTZ Barbers Ltd",
    taxWeek: 19,
    payDate: "2022-08-12",
    role: "Manager – Chesterfield",
    checkBand: "21plus",
    rate: 14.3,
    hours: 42,
    gross: 600.6,
    net: 457.46,
    ytd: 11364.36,
    deductions: "Tax and NI (do not reduce NMW pay)",
    versions: [],
    correction: null,
    source: SCREENSHOTS,
  },
  {
    key: "ravi-2022-w19",
    periodKey: "ravi-apprentice",
    barberId: 3,
    personName: "Ravi Bhachoo",
    employer: "LTZ Barbers Ltd",
    taxWeek: 19,
    payDate: "2022-08-12",
    role: "Apprentice – Sheffield",
    checkBand: "apprentice",
    rate: 4.81,
    hours: 37.5,
    gross: 180.38,
    net: null,
    ytd: 3427.22,
    deductions: "None",
    versions: [],
    correction: null,
    source: SCREENSHOTS,
  },
  {
    key: "connor-2022-w19",
    periodKey: "connor-breen-apprentice",
    barberId: 27,
    personName: "Connor Breen",
    employer: "LTZ Barbers Ltd",
    taxWeek: 19,
    payDate: "2022-08-12",
    role: "Apprentice",
    checkBand: "apprentice",
    rate: 4.81,
    hours: 37.5,
    gross: 180.38,
    net: null,
    ytd: null,
    deductions: null,
    versions: [
      { label: "Original payslip (superseded)", rate: 4.3, hours: 39.5, gross: 169.85 },
      { label: "Revised payslip after breaks adjustment (15 min morning + 15 min afternoon unpaid)", rate: 4.3, hours: 37.5, gross: 161.25 },
    ],
    correction:
      "The payslip showed £4.30/hr in error (the Apr 2021–Mar 2022 apprentice rate). Connor was put on £4.81/hr, the same rate as Ravi Bhachoo (the apprentice rate from Apr 2022) — Martin Wallis-Keyworth, 23 Dec 2026. The check runs at £4.81; both £4.30 versions are kept for audit. Payroll confirms £180.38/week = £4.81 × 37.5h for Aug–Dec 2022, which replaces the earlier £4.30 reading (Martin ruling 24 Dec 2026: payroll overrides).",
    source: SCREENSHOTS,
  },
]

export type PayslipEvidenceCheck = {
  tableLabel: string | null
  bandName: string
  minRate: number | null
  minPay: number | null
  result: "PASS" | "BELOW_NMW" | "INSUFFICIENT_DATA"
  zeroHeadroom: boolean
  shortfall: number
  note: string
}

const round2 = (v: number) => Math.round(v * 100) / 100
// Pence first: 4.81 * 37.5 in floating point is 180.37499…, which would round the wrong way.
const payFor = (rate: number, hours: number) => Math.round(Math.round(rate * 100) * hours) / 100

export function checkPayslipEvidence(e: PayslipEvidencePoint): PayslipEvidenceCheck {
  const t = tableOn(e.payDate)
  const bandName = e.checkBand === "apprentice" ? "Apprentice" : `${t?.topAge ?? 23} and over (top rate)`
  if (!t) return { tableLabel: null, bandName, minRate: null, minPay: null, result: "INSUFFICIENT_DATA", zeroHeadroom: false, shortfall: 0, note: "No statutory table for this date." }
  const minRate = t.rates[e.checkBand] ?? null
  if (minRate == null) return { tableLabel: t.label, bandName, minRate: null, minPay: null, result: "INSUFFICIENT_DATA", zeroHeadroom: false, shortfall: 0, note: "Band not in table." }
  const minPay = payFor(minRate, e.hours)
  const pay = payFor(e.rate, e.hours)
  const shortfall = Math.max(0, round2(minPay - pay))
  const result = shortfall > 0 ? "BELOW_NMW" : "PASS"
  const zeroHeadroom = result === "PASS" && e.rate - minRate <= ZERO_HEADROOM_PER_HOUR
  const note =
    e.checkBand === "21plus"
      ? "Checked against the highest statutory rate, so this passes whatever the person's age."
      : "Checked at the apprentice rate. DOB and apprenticeship start date are still needed to confirm the apprentice rate applied."
  return { tableLabel: t.label, bandName, minRate, minPay, result, zeroHeadroom, shortfall, note }
}

export type PeriodEvidence = {
  dateOfBirth: string | null
  apprenticeStartDate: string | null
  payslips: number
  wageWeeks: number
  /** Historical payslip evidence points held for this period. */
  evidenceWeeks?: number
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number)
  return `${MONTHS[m - 1]} ${y}`
}

export function periodLabel(p: EmploymentPeriod): string {
  const from = p.periodFrom ?? (p.fromMonth ? monthLabel(p.fromMonth) : p.fromYear ? String(p.fromYear) : null)
  const to = p.periodTo ?? (p.toMonth ? monthLabel(p.toMonth) : p.toYear ? String(p.toYear) : null)
  const end = to ?? (p.status === "current" ? "present" : "end not recorded")
  if (!from && !to) return p.status === "current" ? "Current; start not recorded" : "Dates not recorded"
  const exact = !!p.periodFrom && (!!p.periodTo || p.status === "current")
  return `${from ?? "start not recorded"} to ${end}${exact ? "" : " (as stated; exact dates not recorded)"}`
}

/** Payroll line shown with a period (null when the period has no payroll spell). */
export function periodPayrollLine(p: EmploymentPeriod): string | null {
  return p.payroll ? payrollSummary(p.payroll) : null
}

/** Everything HR must still supply before NMW can be checked for this period. */
export function periodGaps(p: EmploymentPeriod, e: PeriodEvidence): string[] {
  if (p.kind === "not-recorded") {
    return ["status for this period (employed, self-employed, officer or not working) — not on the record"]
  }
  if (!nmwApplies(p.kind)) {
    return p.periodFrom || p.status !== "current" ? [] : ["date the move took effect"]
  }
  const g: string[] = []
  if (p.kind === "apprentice-or-employed") g.push("whether apprentice or employed (sets the NMW rate)")
  const pay = p.payroll
  if (!p.periodFrom) {
    g.push(
      pay?.firstPaid
        ? `exact start date (first payroll payment ${fmtPayrollDate(pay.firstPaid)})`
        : p.fromMonth
          ? `exact start date (stated ${monthLabel(p.fromMonth)})`
          : p.fromYear
            ? `exact start date (stated year ${p.fromYear})`
            : "start date",
    )
  }
  if (!p.periodTo && p.status !== "current") {
    g.push(
      pay?.lastPaidLabel
        ? `exact end date (last payroll payment ${pay.lastPaidLabel})`
        : pay?.lastPaid
          ? `exact end date (last payroll payment ${fmtPayrollDate(pay.lastPaid)})`
          : p.toMonth
            ? `exact end date (stated ${monthLabel(p.toMonth)})`
            : p.toYear
              ? `exact end date (stated year ${p.toYear})`
              : "end date",
    )
  }
  if (!e.dateOfBirth) g.push("date of birth")
  if (p.kind === "apprentice" && !e.apprenticeStartDate && !p.periodFrom) g.push("apprenticeship start date")
  if (p.barberId == null) g.push("personnel record in the app (no login, no site)")
  const ev = e.evidenceWeeks ?? 0
  const held = ev ? ` (${ev} week${ev === 1 ? "" : "s"} on file as payslip evidence)` : ""
  if (e.payslips === 0) g.push(`payslips for ${ev ? "the rest of " : ""}the period (from accountant / payroll)${held}`)
  if (e.wageWeeks === 0) g.push(`weekly hours worked for ${ev ? "the rest of " : ""}the period`)
  if (e.wageWeeks === 0 && e.payslips === 0) g.push(`weekly gross pay for ${ev ? "the rest of " : ""}the period`)
  return g
}

/** Weeks inside the period are checkable only when dates, DOB, hours and pay all exist. */
export function periodCheckable(p: EmploymentPeriod, e: PeriodEvidence): boolean {
  return nmwApplies(p.kind) && !!p.periodFrom && !!e.dateOfBirth && (e.payslips > 0 || e.wageWeeks > 0)
}

/**
 * The rolling six-year HMRC window, measured back from today. Uses the same
 * calendar subtraction and the same 6-year line as the retention job.
 */
export function sixYearWindowStart(today: string): string {
  return subtractCalendar(new Date(`${today.slice(0, 10)}T00:00:00Z`), NMW_MIN_YEARS * 12).toISOString().slice(0, 10)
}

/** Latest possible end of a period; null when the end is open or unknown. */
function latestEnd(p: EmploymentPeriod): string | null {
  if (p.status === "current") return null
  if (p.periodTo) return p.periodTo
  if (p.toMonth) return `${p.toMonth}-31`
  if (p.toYear) return `${p.toYear}-12-31`
  return null
}

/** Earliest possible start of a period; null when unknown. */
function earliestStart(p: EmploymentPeriod): string | null {
  if (p.periodFrom) return p.periodFrom
  if (p.fromMonth) return `${p.fromMonth}-01`
  if (p.fromYear) return `${p.fromYear}-01-01`
  return null
}

/**
 * "outside": the whole period ended before the window — kept as a historical
 * record only, with no NMW gaps, no extract rows and no open-issue counts.
 * "partial": started before the window and runs into it — only the in-window
 * part is in scope. Unknown dates stay "in" (never silently dropped).
 */
export type WindowScope = "in" | "partial" | "outside"

export function windowScope(p: EmploymentPeriod, windowStart: string): WindowScope {
  const end = latestEnd(p)
  if (end != null && end < windowStart) return "outside"
  const start = earliestStart(p)
  return start != null && start < windowStart ? "partial" : "in"
}

/** Does a period overlap the window? */
export function periodInWindow(p: EmploymentPeriod, windowStart: string): boolean {
  return windowScope(p, windowStart) !== "outside"
}

export const OUTSIDE_WINDOW_LABEL = "Outside compliance window — historical record"

export function windowScopeLabel(scope: WindowScope, windowStart: string): string | null {
  if (scope === "outside") return OUTSIDE_WINDOW_LABEL
  if (scope === "partial") return `Only the part from ${windowStart} is in the compliance window`
  return null
}

/** Gaps that still matter for the window: none for an outside period; no start date for a partial one. */
export function periodGapsInWindow(p: EmploymentPeriod, e: PeriodEvidence, windowStart: string): string[] {
  const scope = windowScope(p, windowStart)
  if (scope === "outside") return []
  const g = periodGaps(p, e)
  return scope === "partial" ? g.filter((x) => !/start date/.test(x)) : g
}

/** Payslip evidence dated before the window is historical and leaves the extract. */
/** Stated people without an id are matched to a live record by exact name once one exists. */
export function resolveStatedBarbers(stated: EmploymentPeriod[], barbers: { id: number; name: string }[]): EmploymentPeriod[] {
  const byName = new Map(barbers.map((b) => [b.name.trim().toLowerCase(), b.id]))
  return stated.map((p) => {
    if (p.barberId != null) return p
    const id = byName.get(p.personName.trim().toLowerCase())
    return id == null ? p : { ...p, barberId: id }
  })
}

/** Every stated period ended before the window and there are no pay records to check. */
export const isHistoricalOnly = (p: { periods: { scope: WindowScope }[]; weeks: unknown[] }) =>
  p.weeks.length === 0 && p.periods.length > 0 && p.periods.every((x) => x.scope === "outside")

export function evidenceInWindow(e: PayslipEvidencePoint, windowStart: string): boolean {
  return e.payDate >= windowStart
}

// ---------------------------------------------------------------------------
// Apprentice population — evidence-based, never a fixed list
// ---------------------------------------------------------------------------

export type BarberApprenticeFacts = {
  id: number
  name: string
  isApprentice: boolean
  apprenticeStartDate: string | null
  /** Audit history shows the person was ever flagged apprentice / role Apprentice. */
  auditShowsApprentice: boolean
}

export type ApprenticeEvidenceKind = "apprentice-flag" | "apprentice-start-date" | "audit-history" | "stated-period"

export type ApprenticeRecord = {
  key: string
  barberId: number | null
  personName: string
  evidence: ApprenticeEvidenceKind[]
  onSystem: boolean
}

/** True when an audit `detail` shows `is_apprentice` was true or the role was Apprentice. */
export function auditDetailShowsApprentice(detail: unknown): boolean {
  if (!detail || typeof detail !== "object") return false
  const changes = (detail as { changes?: Record<string, { from?: unknown; to?: unknown }> }).changes
  if (!changes) return false
  const flag = changes.is_apprentice ?? changes.isApprentice
  if (flag && (flag.from === true || flag.to === true)) return true
  const role = changes.role
  return !!role && [role.from, role.to].some((v) => typeof v === "string" && /apprentice/i.test(v))
}

/**
 * Everyone whose record shows an apprenticeship. Stated periods add people with
 * no flag (or no record at all). Sorted by name; one row per person.
 */
export function apprenticePopulation(barbers: BarberApprenticeFacts[], stated: EmploymentPeriod[] = STATED_PERIODS): ApprenticeRecord[] {
  const byKey = new Map<string, ApprenticeRecord>()
  const add = (key: string, barberId: number | null, personName: string, ev: ApprenticeEvidenceKind) => {
    const r = byKey.get(key) ?? { key, barberId, personName, evidence: [], onSystem: barberId != null }
    if (!r.evidence.includes(ev)) r.evidence.push(ev)
    byKey.set(key, r)
  }
  for (const b of barbers) {
    const key = `b${b.id}`
    if (b.isApprentice) add(key, b.id, b.name, "apprentice-flag")
    if (b.apprenticeStartDate) add(key, b.id, b.name, "apprentice-start-date")
    if (b.auditShowsApprentice) add(key, b.id, b.name, "audit-history")
  }
  for (const p of stated) {
    if (!nmwApplies(p.kind)) continue
    const key = p.barberId != null ? `b${p.barberId}` : `stated:${p.key}`
    const name = p.barberId != null ? (barbers.find((b) => b.id === p.barberId)?.name ?? p.personName) : p.personName
    add(key, p.barberId, p.barberId != null && name.split(" ").length < 2 ? p.personName : name, "stated-period")
  }
  return [...byKey.values()].sort((a, b) => a.personName.localeCompare(b.personName))
}

export const POPULATION_CAVEAT =
  "The apprentice population may be incomplete until HR's payroll check closes: the definitive list sits in payroll / accountant history, not in the app."

export const APPRENTICE_AUDIT_ACTION = {
  key: "nmw-apprentice-population-check",
  /** Title before Martin widened the action on 23 Dec 2026; used to find the existing row. */
  previousTitle: "Identify every LTZ apprentice from the last 6 years from payroll/accountant records and confirm each has an NMW record",
  title:
    "Complete the 6-year apprentice/employed list — add every person, even short stays, and fill in all missing start/end dates from payroll records",
  functionArea: "HR",
  /** First is the lead owner; all four leaders own it. */
  owners: ["luke", "cosmin", "mario", "ravi"] as const,
  accountable: ["luke", "cosmin"] as const,
  /** Martin moved this from 9 Jan to 1 Jan 2027 on 23 Dec 2026. */
  dueDate: "2027-01-01",
  priority: "High",
  entryType: "Action",
  source: "Martin instruction 23 Dec 2026 (HMRC NMW extract; widened to all leaders)",
  description:
    "Martin instructs ALL leaders (Cosmin, Luke, Mario, Ravi) to add to the apprentice/employed list and fill in the missing dates — including anyone who started and left quickly. Everyone who was ever employed or an apprentice belongs on the list. Luke and Cosmin are accountable for closing this action. The definitive list comes from payroll / accountant records. For each person: make sure they have a record in the app, then supply start and end dates, whether apprentice or employed, date of birth, hours and gross pay so their weeks can be checked. The HMRC extract carries a completeness note until this action is closed. Escalation goes to Cosmin (COO) only.",
  checklist: [
    "Every leader: add anyone you know was employed or an apprentice, even for a short stay",
    "Pull the payroll / accountant list of everyone paid since Dec 2020",
    "Compare it with the apprentice/employed list in the NMW extract",
    "Add a record for anyone missing (no login needed)",
    "For each person: start and end dates, apprentice or employed, date of birth, weekly hours and gross pay",
    "Luke + Cosmin: confirm the list is complete and close this action",
  ],
}

/** Shown on the screen and in the extract until the action above is closed. */
export function completenessNote(action: { id: number; status: string } | null): string | null {
  if (action && /^(closed|done|complete)/i.test(action.status)) return null
  const ref = action ? `HR action #${action.id}` : "the HR payroll check"
  return `COMPLETENESS NOTE: this apprentice/employed list may be incomplete. Leaders are still adding people and missing start/end dates from payroll records (${ref}, due 1 Jan 2027, Luke + Cosmin accountable). Treat the population as provisional until that action is closed.`
}
