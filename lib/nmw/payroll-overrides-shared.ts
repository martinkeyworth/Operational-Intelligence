/**
 * Payroll overrides — Martin's ruling of 24 Dec 2026: where LTZ Barbers Ltd
 * payroll contradicts an earlier statement on a person's record, payroll wins.
 *
 * Single source of truth for both the app mirror (lib/nmw/history-shared.ts)
 * and the audited production script (scripts/apply-payroll-overrides-2026-12-24.mjs),
 * so code and database cannot drift apart. Pure data, no imports: the .mjs
 * script loads this file directly with Node's type stripping.
 *
 * Dates are PAYMENT dates from payroll, not contract dates. A first payment is
 * the earliest evidenced date of employment (it may have started earlier); a
 * last payment marks the end of payroll (pay is often in arrears). Uncertain
 * dates are held as `certain: false` and never presented as exact.
 */

export const PAYROLL_SOURCE =
  "Payroll — LTZ Barbers Ltd Employee Pay Details (printed 23 Dec 2026); Martin ruling 24 Dec 2026: payroll overrides"

export const PAYROLL_RULING_DATE = "2026-12-24"

/** A payroll payment date. `certain: false` = approximate ("~") as printed / read. */
export type PayrollDate = { date: string; certain: boolean }

export type PayrollSpell = {
  key: string
  /** Live barbers row; null only for a record this ruling creates (matched by name). */
  barberId: number | null
  personName: string
  frequency: "weekly" | "monthly" | "single"
  firstPaid: PayrollDate | null
  lastPaid: PayrollDate | null
  /** Human label for the end when payroll only gives a season or month. */
  lastPaidLabel?: string
  weeklyGross?: number
  /** Rate × hours behind weeklyGross, when payroll shows it. */
  rateBasis?: string
  payments?: number
  totalGross?: number
  /** One-off payments outside the regular pay pattern, with their stated meaning. */
  oneOffPayments?: { amount: number; window: string; label: string; explainedBy: string }[]
  /** Facts kept unchanged because payroll is consistent with them. */
  unchanged: string[]
  /** What the data model cannot hold exactly — recorded as a flagged note instead. */
  notRepresentable: string[]
  /** Items HR must resolve; appended to the 6-year list action (#191). */
  hrFlags: string[]
}

const d = (date: string, certain = true): PayrollDate => ({ date, certain })

export const PAYROLL_SPELLS: PayrollSpell[] = [
  {
    key: "daniel-somerset",
    barberId: 28,
    personName: "Daniel Somerset",
    frequency: "weekly",
    firstPaid: d("2020-07-10"),
    lastPaid: d("2022-04-01"),
    unchanged: [],
    notRepresentable: [],
    hrFlags: [],
  },
  {
    key: "cosmin-sustar",
    barberId: 1,
    personName: "Cosmin Sustar",
    frequency: "weekly",
    firstPaid: d("2020-07-10"),
    lastPaid: d("2022-11-04", false),
    unchanged: ["Self-employed from 26 Oct 2022", "COO from Jul 2025"],
    notRepresentable: [
      "Last payroll payment ~4 Nov 2022 is uncertain and falls after the move to self-employed (26 Oct 2022, unchanged), so it cannot be an end-of-employment row; it is held as a flagged note on the self-employed row and in code.",
    ],
    hrFlags: ["Cosmin Sustar — confirm the date of the last payroll payment (~4 Nov 2022, uncertain)."],
  },
  {
    key: "david-adrian",
    barberId: 48,
    personName: "David Adrian",
    frequency: "weekly",
    firstPaid: d("2021-08-20"),
    lastPaid: d("2022-04-01"),
    unchanged: ["Senior barber, Sheffield"],
    notRepresentable: [],
    hrFlags: [],
  },
  {
    key: "ravi-bhachoo",
    barberId: 3,
    personName: "Ravi Bhachoo",
    frequency: "weekly",
    firstPaid: d("2021-04-23"),
    lastPaid: d("2022-09-30", false),
    weeklyGross: 161.25,
    rateBasis: "£4.30 × 37.5h = £161.25/week at first payment; £4.81 × 37.5h = £180.38/week at last payment",
    unchanged: ["Moved to self-employed after the apprenticeship (date still a gap)"],
    notRepresentable: [
      "The date the rate rose from £4.30 to £4.81 is not on payroll as read, so no pay-rate history row is written (an hourly row would otherwise run on to 2026); both rates are kept in the evidence text.",
      "Last payroll payment ~30 Sep 2022 is uncertain: the end-of-payroll row is written from 1 Oct 2022 with date_evidenced = false and marked UNCERTAIN.",
    ],
    hrFlags: [
      "Ravi Bhachoo — confirm the last payroll payment (~30 Sep 2022, uncertain) and the date the rate changed from £4.30 to £4.81.",
    ],
  },
  {
    key: "rowan-stancer",
    barberId: 44,
    personName: "Rowan Stancer",
    frequency: "weekly",
    firstPaid: d("2021-04-30"),
    lastPaid: null,
    weeklyGross: 161.25,
    rateBasis: "£4.30 × 37.5h",
    unchanged: ["Exact start 26 Apr 2021"],
    notRepresentable: [],
    hrFlags: [],
  },
  {
    key: "james-collins",
    barberId: 47,
    personName: "James Collins",
    frequency: "weekly",
    firstPaid: d("2021-11-26"),
    lastPaid: d("2022-01-14"),
    weeklyGross: 161.25,
    unchanged: ["Left 30 Dec 2021 (final payroll payment 14 Jan 2022 is consistent with pay in arrears)"],
    notRepresentable: [
      "Weekly pay £161.25 has no rate/hours breakdown on payroll as read and no weekly-amount pay-basis shape exists, so it is held in the evidence text, not as a payBasis row.",
    ],
    hrFlags: [],
  },
  {
    key: "james-ingram",
    barberId: 49,
    personName: "James Ingram",
    frequency: "weekly",
    firstPaid: d("2021-04-30"),
    lastPaid: d("2022-06-24", false),
    unchanged: ["Left 19 Jun 2022 (consistent with payroll)", "Name on record: James Ingram"],
    notRepresentable: [
      "Payroll spells the surname \"Ingman\" in 2021-22 and \"Ingram\" in 2022-23. The record has one name field, so the name stays \"James Ingram\" and the alternate spelling is a note.",
    ],
    hrFlags: [],
  },
  {
    key: "connor-breen",
    barberId: 27,
    personName: "Connor Breen",
    frequency: "weekly",
    firstPaid: d("2022-08-12"),
    lastPaid: d("2022-12-09", false),
    weeklyGross: 180.38,
    rateBasis: "£4.81 × 37.5h (the correct apprentice rate)",
    unchanged: [],
    notRepresentable: [
      "Last payroll payment ~9 Dec 2022 is uncertain: the end-of-payroll row is written from 10 Dec 2022 with date_evidenced = false and marked UNCERTAIN.",
    ],
    hrFlags: ["Connor Breen — confirm the last payroll payment (~9 Dec 2022, uncertain)."],
  },
  {
    key: "archie-barnes",
    barberId: 31,
    personName: "Archie Barnes",
    frequency: "weekly",
    firstPaid: d("2022-09-09"),
    lastPaid: d("2023-01-13", false),
    unchanged: ["Left 11 Jan 2023 (consistent with payroll)"],
    notRepresentable: ["Payroll does not say whether he was an apprentice or employed; that gap stays open."],
    hrFlags: [],
  },
  {
    key: "tom-wood",
    barberId: 29,
    personName: "Tom Wood",
    frequency: "weekly",
    firstPaid: d("2023-07-28"),
    lastPaid: null,
    lastPaidLabel: "spring 2024 (only 4 payments in 2024-25; exact last date uncertain)",
    payments: undefined,
    unchanged: [],
    notRepresentable: [
      "Payroll gives only \"spring 2024\" for the last payment, so no end-of-payroll row is written (any date would be invented). The end is a flagged note and stays a gap.",
    ],
    hrFlags: ["Tom Wood — confirm the last payroll payment (spring 2024; only 4 payments in 2024-25)."],
  },
  {
    key: "finlay-wattam",
    barberId: 19,
    personName: "Finlay Wattam",
    frequency: "weekly",
    firstPaid: d("2024-08-02"),
    lastPaid: d("2025-03-07", false),
    lastPaidLabel: "~Mar 2025 (uncertain)",
    unchanged: ["No payroll after Mar 2025 (existing end-of-payroll row from 8 Mar 2025 kept)"],
    notRepresentable: [
      "Only 10 payslips (Jan–Mar 2025) are held in the app; Aug–Dec 2024 payslips are not, so those weeks cannot be NMW-checked yet.",
    ],
    hrFlags: ["Finlay Wattam — supply payslips from 2 Aug 2024 to Dec 2024 and confirm the last payroll payment (~Mar 2025)."],
  },
  {
    key: "logan-stead",
    barberId: 10,
    personName: "Logan Stead",
    frequency: "weekly",
    firstPaid: d("2025-05-09"),
    lastPaid: null,
    lastPaidLabel: "late Nov 2025",
    unchanged: ["Self-employed from 17 Nov 2025", "First payroll 9 May 2025"],
    notRepresentable: [
      "Payroll gives \"late Nov 2025\" only; the self-employed row from 17 Nov 2025 (unchanged) already ends the employed spell, so no separate end row is written.",
    ],
    hrFlags: [],
  },
  {
    key: "leland-procter",
    barberId: 11,
    personName: "Leland Procter",
    frequency: "weekly",
    firstPaid: d("2025-11-14"),
    lastPaid: d("2026-04-03"),
    weeklyGross: 120.8,
    payments: 21,
    unchanged: ["First payroll 14 Nov 2025", "21 payments"],
    notRepresentable: [
      "The 21 payslips stored in the app are dated 14 Nov 2025 – 8 May 2026 and two show £128.00, whereas payroll shows 21 payments of £120.80 ending 3 Apr 2026. Stored payslip documents are not rewritten; the conflict is flagged for HR.",
      "The self-employment start date is not on payroll; the existing rows from 9 May 2026 were derived from the stored payslips and stay, with payroll's end recorded from 4 Apr 2026.",
    ],
    hrFlags: [
      "Leland Procter — stored payslips (to 8 May 2026, two at £128.00) conflict with payroll (21 × £120.80, 14 Nov 2025 – 3 Apr 2026). Reconcile the payslip documents and confirm the self-employment start date.",
    ],
  },
  {
    key: "taylor-wright-bennett",
    barberId: 20,
    personName: "Taylor Wright Bennett",
    frequency: "single",
    firstPaid: d("2025-06-20", false),
    lastPaid: d("2025-06-20", false),
    lastPaidLabel: "Jun–Jul 2025 (week uncertain)",
    totalGross: 158.55,
    payments: 1,
    unchanged: ["Single payment, Jun–Jul 2025 (stored payslip 20 Jun 2025 is in that range)"],
    notRepresentable: [
      "Payroll shows £158.55; the stored payslip shows £143.45. The stored payslip document is not rewritten; the conflict is flagged for HR.",
    ],
    hrFlags: ["Taylor Wright Bennett — payroll shows £158.55, the stored payslip shows £143.45. Confirm the gross and the pay week."],
  },
  {
    key: "leighton-beaumont-linnett",
    barberId: 21,
    personName: "Leighton Beaumont Linnett",
    frequency: "single",
    firstPaid: d("2026-03-27", false),
    lastPaid: d("2026-03-27", false),
    lastPaidLabel: "Mar 2026 (week uncertain)",
    totalGross: 120.8,
    payments: 1,
    unchanged: ["Single payment £120.80 in Mar 2026 (matches the stored payslip of 27 Mar 2026)"],
    notRepresentable: [
      "Payroll gives only Mar 2026 for the single payment; the 27 Mar 2026 date is taken from the stored payslip and is recorded as not evidenced by payroll.",
    ],
    hrFlags: [],
  },
  {
    key: "morgan-herring",
    barberId: 46,
    personName: "Morgan Herring",
    frequency: "single",
    firstPaid: d("2021-08-13"),
    lastPaid: d("2021-08-13"),
    totalGross: 141.9,
    payments: 1,
    unchanged: ["Role to be confirmed"],
    notRepresentable: [
      "A single week's pay (week of 13 Aug 2021) has no hours or rate on payroll as read. It is recorded as employed from 13 Aug 2021 and not on payroll from 14 Aug 2021 (both date_evidenced = false); the hours worked remain a gap.",
    ],
    hrFlags: [],
  },
  {
    key: "luke-dilly",
    barberId: 4,
    personName: "Luke Dilly",
    frequency: "weekly",
    firstPaid: null,
    lastPaid: d("2022-06-10"),
    weeklyGross: 180.38,
    rateBasis: "£4.81 × 37.5h (apprentice rate)",
    unchanged: ["Apprentice/employed 29 Oct 2019 – 3 Jun 2022", "Self-employed from 4 Jun 2022"],
    oneOffPayments: [{ amount: 323.23, window: "Jun–Dec 2022", label: "holiday pay", explainedBy: "Martin, 24 Dec 2026" }],
    notRepresentable: [
      "ONE one-off payroll payment of £323.23 in Jun–Dec 2022 = HOLIDAY PAY (explained by Martin, 24 Dec 2026). The history model has no row type for a one-off payment and payroll gives no exact date, so it is held as a labelled audit note (not an HR flag) — no date is invented.",
    ],
    hrFlags: [],
  },
  {
    key: "bradley-allott",
    barberId: null,
    personName: "Bradley Allott",
    frequency: "weekly",
    firstPaid: d("2021-08-13"),
    lastPaid: d("2021-10-29"),
    totalGross: 3386,
    unchanged: [],
    notRepresentable: [
      "Full name Bradley Allott (Martin, 24 Dec 2026). Site LTZ Woodseats and left by resignation (Martin, 24 Dec 2026). Role and type are unknown; role \"To be identified\".",
      "Exact resignation date not stated; the leaving date is the last payroll payment (29 Oct 2021).",
      "Total paid is approximate (~£3,386); it is held in the evidence text only.",
    ],
    hrFlags: [
      "Bradley Allott — on LTZ Barbers Ltd payroll 13 Aug – 29 Oct 2021 (~£3,386), LTZ Woodseats, resigned. Complete the record (role, apprentice or employed, DOB, exact resignation date if known).",
    ],
  },
  {
    key: "martin-wallis-keyworth",
    barberId: 14,
    personName: "Martin Wallis-Keyworth",
    frequency: "monthly",
    firstPaid: null,
    lastPaid: null,
    lastPaidLabel: "monthly throughout all six years (to date)",
    unchanged: ["From 2017 (Martin statement)"],
    notRepresentable: [],
    hrFlags: [],
  },
]

export function payrollFor(key: string): PayrollSpell {
  const s = PAYROLL_SPELLS.find((p) => p.key === key)
  if (!s) throw new Error(`no payroll spell ${key}`)
  return s
}

export function dayAfter(date: string): string {
  const t = new Date(`${date}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + 1)
  return t.toISOString().slice(0, 10)
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
export function fmtPayrollDate(p: PayrollDate): string {
  const [y, m, day] = p.date.split("-").map(Number)
  const s = `${day} ${MON[m - 1]} ${y}`
  return p.certain ? s : `~${s} (uncertain)`
}

/** One-line payroll summary for notes and evidence text. */
export function payrollSummary(s: PayrollSpell): string {
  if (!s.firstPaid && !s.lastPaid && !s.lastPaidLabel) return "Not on LTZ Barbers Ltd payroll in any tax year 2020-21 to 2025-26."
  const from = s.firstPaid ? `first paid ${fmtPayrollDate(s.firstPaid)}` : null
  const to = s.lastPaidLabel ? `last paid ${s.lastPaidLabel}` : s.lastPaid ? `last paid ${fmtPayrollDate(s.lastPaid)}` : null
  const money = [
    s.weeklyGross != null ? `£${s.weeklyGross.toFixed(2)}/week` : null,
    s.totalGross != null ? `£${s.totalGross.toFixed(2)}${s.frequency === "single" ? " single payment" : " total"}` : null,
    s.payments != null ? `${s.payments} payment${s.payments === 1 ? "" : "s"}` : null,
  ].filter(Boolean)
  return `Payroll: ${[from, to].filter(Boolean).join(", ")}${money.length ? ` (${money.join(", ")})` : ""}.`
}

// ---------------------------------------------------------------------------
// Database plan, applied by scripts/apply-payroll-overrides-2026-12-24.mjs
// ---------------------------------------------------------------------------

const P = `${PAYROLL_SOURCE}.`
const MAY_EARLIER = "Employment may have started earlier (first payment date, not a contract start)."
const UNCERTAIN = "UNCERTAIN — payroll-derived approximate date, exact date not established; flagged for HR."

export type NewPerson = { name: string; siteId: number; role: string; note: string }

/**
 * Martin, 24 Dec 2026 (applied by scripts/apply-martin-24dec-people-updates.mjs).
 * Bradley Allott: site LTZ Woodseats, left by resignation. The payroll spell
 * (13 Aug – 29 Oct 2021) is unchanged; the leaving date is the last payroll
 * payment because no resignation date was given. Names follow payroll spelling
 * (standing ruling) — Tom Wood and James Ingram already match, so check only.
 */
export const MARTIN_24DEC_SOURCE = "Martin instruction 24 Dec 2026 (site and resignation; payroll spelling and start dates take precedence)"
export const BRADLEY_UPDATE = {
  name: "Bradley Allott",
  barberId: 55,
  fromSiteId: 1,
  toSiteId: 3,
  leavingDate: "2021-10-29",
  lifecycleFrom: "2021-10-30",
  leavingReason: "Resigned",
} as const
export const NAME_CHECKS: { barberId: number; name: string; note: string }[] = [
  { barberId: 29, name: "Tom Wood", note: "Payroll prints \"T Wood\" — surname Wood." },
  { barberId: 49, name: "James Ingram", note: "Payroll spells \"Ingman\" in 2021-22 and \"Ingram\" in 2022-23; later year wins." },
]

export const PAYROLL_NEW_PEOPLE: NewPerson[] = [
  {
    name: "Bradley Allott",
    siteId: 1,
    role: "To be identified",
    note: `${P} On payroll 13 Aug – 29 Oct 2021 (~£3,386 total). Full name Bradley Allott (Martin, 24 Dec 2026). External person, no login. Created under LTZ Soresby; moved to LTZ Woodseats on Martin's instruction 24 Dec 2026. Flagged for HR to complete.`,
  },
]

/**
 * Martin's standing rule (24 Dec 2026): a person with no payroll data and no
 * revenue or RTB data is removed from the app. Only people Martin has NAMED are
 * listed here — the rule is never applied automatically to anyone else.
 * The script deletes the barbers row only if it still matches (name, no login)
 * and nothing else references it; the creation audit row stays as the trail.
 */
export type DeletePerson = { barberId: number; name: string; why: string }

export const PAYROLL_DELETE_PEOPLE: DeletePerson[] = [
  {
    barberId: 45,
    name: "Adam Guest",
    why: "Martin instruction 24 Dec 2026: no LTZ Barbers Ltd payroll record in any of the six tax years (2020-21 to 2025-26) and no revenue or RTB data — removed under Martin's standing rule (no payroll + no revenue/RTB data = removed from the app).",
  },
]

/** Rows that contradict payroll. Removed only if the stored attr/date still match; the old row is kept in hr_audit_log. */
export type SupersedeOp = { id: number; barberId: number; attr: string; from: string; why: string }

export const PAYROLL_SUPERSEDE: SupersedeOp[] = [
  { id: 127, barberId: 28, attr: "employmentType", from: "2021-04-01", why: "Daniel Somerset first paid 10 Jul 2020, not Apr 2021" },
  { id: 128, barberId: 28, attr: "employmentType", from: "2025-01-01", why: "Daniel Somerset last paid 1 Apr 2022 (not 2021–2024)" },
  { id: 111, barberId: 1, attr: "employmentType", from: "2021-04-01", why: "Cosmin Sustar first paid 10 Jul 2020, not Apr 2021" },
  { id: 161, barberId: 1, attr: "employmentType", from: "2022-10-26", why: "Evidence text said employed from Apr 2021; re-recorded with the payroll start (self-employed date unchanged)" },
  { id: 114, barberId: 3, attr: "employmentType", from: "2021-01-01", why: "Ravi Bhachoo first paid 23 Apr 2021" },
  { id: 115, barberId: 3, attr: "employmentType", from: "2022-08-13", why: "Ravi Bhachoo on payroll to ~30 Sep 2022, not only to 12 Aug 2022" },
  { id: 165, barberId: 44, attr: "employmentType", from: "2021-04-26", why: "Evidence text called the 28 May 2021 payslip his first; it was his fifth (start 26 Apr 2021 unchanged)" },
  { id: 126, barberId: 27, attr: "employmentType", from: "2022-08-17", why: "Connor Breen on payroll to ~9 Dec 2022, not only the Aug 2022 week" },
  { id: 78, barberId: 19, attr: "employmentType", from: "2024-12-28", why: "Finlay Wattam first paid 2 Aug 2024" },
  { id: 36, barberId: 10, attr: "employmentType", from: "2025-11-08", why: "Logan Stead on payroll to late Nov 2025; the gap row from 8 Nov contradicts payroll (self-employed from 17 Nov unchanged)" },
  { id: 56, barberId: 14, attr: "employmentType", from: "2025-11-01", why: "Martin on monthly payroll throughout; the 'not evidenced' row from 1 Nov 2025 contradicts payroll" },
  { id: 118, barberId: 14, attr: "employmentType", from: "2017-01-01", why: "Evidence text carried a payroll CONFLICT note now resolved by payroll (monthly throughout)" },
]

export type HistoryInsert = {
  /** barbers.id, or the name of a record this plan creates. */
  who: number | string
  attr: "employmentType"
  value: string | null
  from: string
  evidenced: boolean
  evidence: string
}

const employedFrom = (who: number | string, date: string, extra: string): HistoryInsert => ({
  who,
  attr: "employmentType",
  value: "employed",
  from: date,
  evidenced: false,
  evidence: `${P} First payroll payment ${fmtPayrollDate(d(date))}. ${MAY_EARLIER} ${extra}`.trim(),
})

const offPayrollFrom = (who: number | string, last: PayrollDate, extra: string): HistoryInsert => ({
  who,
  attr: "employmentType",
  value: null,
  from: dayAfter(last.date),
  evidenced: false,
  evidence: `${P} Last payroll payment ${fmtPayrollDate(last)}; no payroll payment after it. ${last.certain ? "" : UNCERTAIN} ${extra}`.replace(/\s+/g, " ").trim(),
})

export const PAYROLL_HISTORY_INSERTS: HistoryInsert[] = [
  employedFrom(28, "2020-07-10", "Employed (senior barber / manager). Replaces the Apr 2021 start."),
  offPayrollFrom(28, d("2022-04-01"), "Replaces the earlier 2021–2024 span (left in 2024)."),

  employedFrom(1, "2020-07-10", "Employed spell starts Jul 2020. Replaces the Apr 2021 start."),
  {
    who: 1,
    attr: "employmentType",
    value: "self-employed",
    from: "2022-10-26",
    evidenced: true,
    evidence: `${P} Self-employed from 26 Oct 2022 (Martin statement 23 Dec 2026 — unchanged). Employed spell on payroll from Jul 2020 (first paid 10 Jul 2020) to 25 Oct 2022. Last payroll payment ~4 Nov 2022 (${UNCERTAIN}) — after this date, consistent with pay in arrears.`,
  },

  employedFrom(48, "2021-08-20", "Employed (senior barber, Sheffield)."),
  offPayrollFrom(48, d("2022-04-01"), ""),

  employedFrom(3, "2021-04-23", "Apprentice (apprentices are employees). First payment £161.25/week = £4.30 × 37.5h."),
  offPayrollFrom(3, d("2022-09-30", false), "Last payment £180.38/week = £4.81 × 37.5h. Then self-employed (move date a gap)."),

  {
    who: 44,
    attr: "employmentType",
    value: "employed",
    from: "2021-04-26",
    evidenced: true,
    evidence: `${P} Apprentice from 26 Apr 2021 (exact start, Martin 23 Dec 2026 — stands). First LTZ pay 30 Apr 2021. The 28 May 2021 payslip (tax wk 8) was his FIFTH LTZ payslip, not his first; its YTD £806.25 (5 × £161.25) is LTZ's own payments, not a previous employer's pay.`,
  },

  employedFrom(47, "2021-11-26", "£161.25/week. Left 30 Dec 2021 (unchanged); final payment 14 Jan 2022 consistent with pay in arrears."),

  employedFrom(49, "2021-04-30", "Payroll spells the surname \"Ingman\" in 2021-22 and \"Ingram\" in 2022-23. Last payment ~24 Jun 2022 (uncertain); left 19 Jun 2022 (unchanged) is consistent with payroll."),

  offPayrollFrom(27, d("2022-12-09", false), "£180.38/week = £4.81 × 37.5h, the correct apprentice rate (replaces the earlier £4.30 reading)."),

  employedFrom(31, "2022-09-09", "On payroll, so an employee; apprentice or employed still not stated. Last payment ~13 Jan 2023 (uncertain); left 11 Jan 2023 (unchanged) is consistent."),

  employedFrom(29, "2023-07-28", "Last payment spring 2024 (only 4 payments in 2024-25; exact date uncertain) — no end row written, end flagged for HR."),

  employedFrom(19, "2024-08-02", "Last payment ~Mar 2025 (uncertain; existing end row from 8 Mar 2025 kept). Replaces the start derived from the first stored payslip (3 Jan 2025)."),

  offPayrollFrom(11, d("2026-04-03"), "21 payments of £120.80/week from 14 Nov 2025. Stored payslips (to 8 May 2026, two at £128.00) conflict — flagged for HR. Self-employment start date not on payroll."),

  employedFrom(46, "2021-08-13", "Single week's pay, week of 13 Aug 2021, £141.90. Hours not on payroll as read."),
  offPayrollFrom(46, d("2021-08-13"), "Single week's pay only (week of 13 Aug 2021, £141.90)."),

  employedFrom("Bradley Allott", "2021-08-13", "About £3,386 paid in total. Record to be completed by HR."),
  offPayrollFrom("Bradley Allott", d("2021-10-29"), ""),

  {
    who: 14,
    attr: "employmentType",
    value: "employed",
    from: "2017-01-01",
    evidenced: false,
    evidence: `${P} On LTZ Barbers Ltd monthly payroll throughout all six years (2020-21 to 2025-26). From 2017 per Martin statement 23 Dec 2026 (year only). Resolves the earlier "no payslip after 31 Oct 2025" conflict.`,
  },
]

/** Flagged notes for HR, one audit row each (no history row can hold them). */
export const PAYROLL_FLAGS = PAYROLL_SPELLS.filter((s) => s.hrFlags.length > 0 || s.notRepresentable.length > 0)

/** Labels appended to the 6-year list action (#191) checklist. */
export const PAYROLL_CHECKLIST_ACTION_ID = 191
export const PAYROLL_CHECKLIST_PREFIX = "HR (24 Dec payroll overrides): "
export const PAYROLL_CHECKLIST_ADDITIONS: string[] = PAYROLL_SPELLS.flatMap((s) => s.hrFlags).map((f) => `${PAYROLL_CHECKLIST_PREFIX}${f}`)

// ---------------------------------------------------------------------------
// Martin ruling 24 Dec 2026 (applied by scripts/apply-martin-24dec-payroll-types.mjs)
// A. #191 checklist items that payroll answers are completed automatically.
// B. Anyone on payroll is Employed or an Apprentice. Apprentice = payroll pay
//    matches the apprentice NMW rate in force × hours (stated rate × hours only);
//    otherwise Employed. People with no payroll data are not touched.
// ---------------------------------------------------------------------------

export const PAYROLL_TYPE_EVIDENCE =
  "Payroll (LTZ Barbers Ltd) — type established by payroll presence and NMW rate pattern, Martin ruling 24 Dec 2026"

export const PAYROLL_AUTO_SOURCE = "Payroll — Martin ruling 24 Dec 2026: payroll precedence, auto-processed"

/** Apprentice NMW rates by April table (kept identical to lib/nmw/nmw-shared.ts NMW_TABLES). */
export const APPRENTICE_RATES: { from: string; rate: number }[] = [
  { from: "2020-04-01", rate: 4.15 },
  { from: "2021-04-01", rate: 4.3 },
  { from: "2022-04-01", rate: 4.81 },
  { from: "2023-04-01", rate: 5.28 },
  { from: "2024-04-01", rate: 6.4 },
  { from: "2025-04-01", rate: 7.55 },
  { from: "2026-04-01", rate: 8.0 },
]

export function apprenticeRateOn(date: string): number | null {
  let r: number | null = null
  for (const t of APPRENTICE_RATES) if (t.from <= date) r = t.rate
  return r
}

/** A payroll observation: rate × hours paid on a date (from payroll rate basis or a stored payslip). */
export type RateObservation = { date: string; rate: number; hours: number; source: string }

/** Apprentice only when EVERY observation's rate equals the apprentice rate in force (±1p) and hours > 0. */
export function payrollTypeFor(obs: readonly RateObservation[]): { type: "apprentice" | "employed"; basis: string } {
  if (!obs.length) return { type: "employed", basis: "on payroll; payroll as read shows no rate × hours, so the apprentice pattern cannot be shown → Employed" }
  const mismatch = obs.find((o) => {
    const a = apprenticeRateOn(o.date)
    return !(o.hours > 0) || a == null || Math.abs(o.rate - a) > 0.01
  })
  const fmt = (o: RateObservation) => `£${o.rate.toFixed(2)} × ${o.hours}h on ${o.date} (${o.source}; apprentice rate then £${apprenticeRateOn(o.date)?.toFixed(2) ?? "n/a"})`
  if (mismatch) return { type: "employed", basis: `pay does not match the apprentice rate pattern: ${fmt(mismatch)} → Employed` }
  return { type: "apprentice", basis: `pay matches the apprentice rate pattern: ${obs.map(fmt).join("; ")} → Apprentice` }
}

export type PayrollTypeRow = {
  barberId: number
  name: string
  /** person_attribute_history row (attr employmentType, value employed) re-recorded with payroll evidence. */
  rowIds: number[]
  obs: RateObservation[]
  /** Set barbers.is_apprentice = true (only for leavers; it is a current-status flag). */
  setApprenticeFlag?: boolean
  note?: string
}

const PS = "stored payslip"
const PR = "payroll rate basis"
export const JAMES_INGRAM_SOURCE = "payroll weekly gross ÷ 37.5h, Martin instruction 24 Dec 2026"

export const PAYROLL_TYPE_ROWS: PayrollTypeRow[] = [
  { barberId: 28, name: "Daniel Somerset", rowIds: [196], obs: [] },
  { barberId: 1, name: "Cosmin", rowIds: [198], obs: [] },
  { barberId: 48, name: "David Adrian", rowIds: [200], obs: [] },
  { barberId: 3, name: "Ravi", rowIds: [202], obs: [{ date: "2021-04-23", rate: 4.3, hours: 37.5, source: PR }, { date: "2022-09-30", rate: 4.81, hours: 37.5, source: PR }], note: "Apprentice flag not set: Ravi is active and now self-employed; the flag is current status." },
  { barberId: 44, name: "Rowan Stancer", rowIds: [204], obs: [{ date: "2021-04-30", rate: 4.3, hours: 37.5, source: PR }], setApprenticeFlag: true },
  { barberId: 47, name: "James Collins", rowIds: [205], obs: [], note: "£161.25/week equals £4.30 × 37.5h, but payroll as read shows no rate or hours, so the pattern is not established." },
  {
    barberId: 49,
    name: "James Ingram",
    rowIds: [206],
    obs: [
      { date: "2021-04-30", rate: 4.3, hours: 37.5, source: JAMES_INGRAM_SOURCE },
      { date: "2022-06-24", rate: 4.81, hours: 37.5, source: JAMES_INGRAM_SOURCE },
    ],
    setApprenticeFlag: true,
    note: "Weekly gross £161.25 (2021-22) = £4.30 × 37.5h and £180.38 (2022-23) = £4.81 × 37.5h, as stated by Martin 24 Dec 2026. The 2022-23 observation is dated at the uncertain last payment (~24 Jun 2022); the exact first 2022-23 pay date is not held.",
  },
  { barberId: 27, name: "Connor Breen", rowIds: [125], obs: [{ date: "2022-08-12", rate: 4.81, hours: 37.5, source: PR }] },
  { barberId: 31, name: "Archie Barnes", rowIds: [208], obs: [] },
  { barberId: 29, name: "Tom Wood", rowIds: [209], obs: [], note: "Existing apprentice flag (Martin's list, 23 Dec) kept; payroll as read has no rate × hours to establish it." },
  { barberId: 19, name: "Finlay Wattam", rowIds: [210], obs: [{ date: "2025-01-03", rate: 6.4, hours: 16.8, source: PS }, { date: "2025-03-07", rate: 6.4, hours: 42, source: PS }] },
  { barberId: 10, name: "Logan", rowIds: [35], obs: [{ date: "2025-05-09", rate: 7.55, hours: 30, source: PS }, { date: "2025-11-07", rate: 7.55, hours: 30, source: PS }], note: "Apprentice result from the pay-rate pattern only; no apprenticeship agreement or DOB is held. Recorded in evidence text, NOT fed to the NMW engine; apprentice flag not set (active, now self-employed). Flagged for HR." },
  { barberId: 11, name: "Leland Procter", rowIds: [41], obs: [{ date: "2025-11-14", rate: 7.55, hours: 16, source: PS }, { date: "2026-05-08", rate: 8.0, hours: 16, source: PS }] },
  { barberId: 20, name: "Taylor Wright Bennett", rowIds: [83], obs: [{ date: "2025-06-20", rate: 7.55, hours: 19, source: PS }] },
  { barberId: 21, name: "Leighton Beaumont Linnett", rowIds: [88], obs: [{ date: "2026-03-27", rate: 7.55, hours: 16, source: PS }] },
  { barberId: 46, name: "Morgan Herring", rowIds: [212], obs: [] },
  { barberId: 4, name: "Luke", rowIds: [157], obs: [{ date: "2022-06-10", rate: 4.81, hours: 37.5, source: PR }], note: "Apprentice flag not set: Luke is active and now self-employed." },
  { barberId: 55, name: "Bradley Allott", rowIds: [214], obs: [] },
  { barberId: 14, name: "Martin Wallis-Keyworth", rowIds: [216, 55], obs: [], note: "Monthly salary (£1,047.50 on stored payslips, no hourly rate)." },
]

/** #191 checklist items payroll answers, matched by label prefix, with what payroll says. */
export const CHECKLIST_191_AUTO: { prefix: string; answer: string }[] = [
  { prefix: "Pull the payroll / accountant list", answer: "LTZ Barbers Ltd Employee Pay Details for tax years 2020-21 to 2025-26 pulled and applied (PR #87)." },
  { prefix: "Compare it with the apprentice/employed list", answer: "Compared person by person in PR #87; spells re-recorded from payroll." },
  { prefix: "Add a record for anyone missing", answer: "Bradley Allott (#55) created; nobody else on payroll is missing a record." },
  { prefix: "HR (23 Dec populate): Cosmin — Martin said payroll ended Feb 2022", answer: "Payroll overrides the Feb 2022 statement: on payroll to ~4 Nov 2022. The uncertain exact last date stays open as its own item." },
  { prefix: "HR (23 Dec populate): Martin — listed as employed 2017", answer: "Payroll shows Martin paid monthly throughout all six years to date: current status Employed." },
]
