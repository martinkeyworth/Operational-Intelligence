// Preview seed decisions (21 Dec 2026) and how existing action types become
// decisions. Pure, client-safe. Only facts supplied by Martin on 21 Dec 2026
// or already in the repo are used; anything else is labelled missing or
// unconfirmed. No dates, amounts or people are invented.
import {
  COSMIN,
  LUKE,
  MARIO,
  MARTIN,
  PREVIEW_SEED_LABEL,
  RAVI,
  addWorkingDays,
  type Decision,
  type SupportingFact,
} from "@/lib/decisions/decision-shared"

export const SEED_DATE = "2026-12-21"

const PIPELINE_REF = "PR #45 branch v0/barber-contact-pipeline-preview · lib/recruitment/pipeline-shared.ts (not on main yet)"

/** Martin's chair terms, verbatim from PR #45 CHAIR_TERMS. */
export const PR45_CHAIR_TERMS = [
  "Self-employed split up to 80% in the barber's favour (up to 80/20)",
  "Training / assessor opportunities too, which are salaried, with the training paid for",
  "CPD paid for",
  "Shareholding available once a career path is agreed",
]

export const JAKE_TOTAL_ALTERNATIVES = ["£944", "£976", "£1,000.91"]

const stated = (note: string): SupportingFact["source"] => ({ kind: "stated", by: "Martin", note })

export const SEED_DECISIONS: Decision[] = [
  {
    id: "pipeline-approval",
    kind: "one-off",
    area: "Recruitment",
    title: "Approve the barber contact pipeline (PR #45)",
    question: "Should the barber contact pipeline, its exemplar outreach template and chair terms go live as written?",
    options: [
      { id: "approve", label: "Approve" },
      { id: "amend", label: "Amend (say what)" },
      { id: "reject", label: "Reject" },
    ],
    facts: [
      { label: "Exemplar template", value: "barber-outreach/2 — barber-chair wording only; other candidate types have no approved wording", source: { kind: "repo", ref: PIPELINE_REF } },
      ...PR45_CHAIR_TERMS.map((t, i) => ({ label: `Chair term ${i + 1}`, value: t, source: { kind: "repo", ref: `${PIPELINE_REF} · CHAIR_TERMS` } }) satisfies SupportingFact),
      { label: "Sending", value: "The app never sends; each message needs Martin's hash-locked approval", source: { kind: "repo", ref: PIPELINE_REF } },
    ],
    ownerEmails: [LUKE, COSMIN],
    decideBy: addWorkingDays(SEED_DATE, 3),
    decideByNote: "Default +3 working days from 21 Dec 2026. Martin can change it.",
    decideByEditors: [MARTIN],
    consequence: "PR #45 stays a draft; no candidate outreach can be prepared and PR #46 (stacked on it) stays blocked.",
    seedLabel: PREVIEW_SEED_LABEL,
    origin: "Pipeline approval",
  },
  {
    id: "jake-payslip-questions",
    kind: "one-off",
    area: "Payroll",
    title: "Jake Wright payslip questions (20 Dec email)",
    question: "Answer the five payslip questions and agree what Jake is owed.",
    options: [
      { id: "agree", label: "Agree the answers and the total" },
      { id: "need-info", label: "Need more information first" },
    ],
    subItems: [
      { id: "start-date", question: "What is Jake's start date?" },
      { id: "we-14-nov", question: "w/e 14 Nov: was the correct pay £104 or £160?", alternatives: ["£104", "£160"] },
      { id: "we-28-nov", question: "w/e 28 Nov: what deductions apply?" },
      { id: "we-12-dec", question: "w/e 12 Dec: what arrears are owed?" },
      { id: "total", question: "Which total is right?", alternatives: JAKE_TOTAL_ALTERNATIVES },
    ],
    facts: [
      { label: "Questions", value: "Start date; w/e 14 Nov £104 vs £160; w/e 28 Nov deductions; w/e 12 Dec arrears; total", source: stated("20 Dec email") },
      { label: "Candidate totals (alternatives, none settled)", value: JAKE_TOTAL_ALTERNATIVES.join(" / "), source: stated("20 Dec email") },
      { label: "Start date", value: null, source: { kind: "missing", note: "not in the fact pack or the brief" } },
    ],
    ownerEmails: [COSMIN, LUKE],
    decideBy: null,
    decideByNote: "Not set — no date was given.",
    decideByEditors: [MARTIN, COSMIN],
    consequence: "Jake's pay stays unresolved and any amount owed is not paid or recorded.",
    seedLabel: PREVIEW_SEED_LABEL,
    origin: "HR / payroll query",
  },
  {
    id: "taxassist-we-26-dec",
    kind: "one-off",
    area: "Payroll",
    title: "TaxAssist w/e 26 Dec exceptions",
    question: "Resolve the exceptions so the w/e 26 Dec TaxAssist run can be approved.",
    options: [
      { id: "approve", label: "Approve the run" },
      { id: "hold", label: "Hold the run" },
    ],
    subItems: [
      { id: "logan-status", question: "Logan: what is his employment status?" },
      { id: "martin-status", question: "Martin: what is his employment status?" },
      { id: "jake-xmas", question: "Jake: Christmas Day 3h on the rota — worked, holiday or remove?" },
    ],
    facts: [
      { label: "Exceptions", value: "Logan / Martin employment status; Jake Christmas Day 3h rota", source: stated("21 Dec brief") },
      { label: "Pay week rule", value: "Sun–Sat, keyed by Saturday; sending switched off", source: { kind: "repo", ref: "lib/taxassist/run-shared.ts" } },
    ],
    ownerEmails: [COSMIN, LUKE],
    decideBy: null,
    decideByNote: "Not set — no date was given.",
    decideByEditors: [MARTIN, COSMIN],
    consequence: "The w/e 26 Dec run stays pending HR and nothing goes to TaxAssist.",
    seedLabel: PREVIEW_SEED_LABEL,
    origin: "TaxAssist approval",
  },
  {
    id: "coo-narrative-weekly",
    kind: "recurring",
    recurrence: "Every week, after the weekly analysis requests it",
    area: "Cadence",
    title: "COO narrative for the weekly board report",
    question: "Submit the COO narrative for this week's board report, or let it go without one.",
    options: [
      { id: "submitted", label: "Narrative submitted" },
      { id: "skip", label: "Send this week without a narrative" },
    ],
    facts: [
      { label: "Rule", value: "Requested after analysis; the report auto-advances without it after 24h", source: { kind: "repo", ref: "lib/weekly-workflow.ts · CADENCE_AUTO_ADVANCE_AFTER_MS" } },
      { label: "This week's request time", value: null, source: { kind: "missing", note: "set when the weekly analysis runs" } },
    ],
    ownerEmails: [COSMIN],
    decideBy: null,
    decideByNote: "Set each week from the analysis request (+24h).",
    decideByEditors: [COSMIN],
    consequence: "The board report goes out without the COO narrative.",
    seedLabel: PREVIEW_SEED_LABEL,
    origin: "Weekly cadence",
  },
  {
    id: "cpd-reviews-overdue",
    kind: "one-off",
    area: "Training",
    title: "CPD plan reviews overdue",
    question: "Review each overdue CPD plan, or agree a date for it.",
    options: [
      { id: "reviewed", label: "Reviews done / dated" },
      { id: "defer", label: "Defer with a reason" },
    ],
    facts: [
      { label: "Rule", value: "Plans are reviewed monthly; 7-day grace before a chase", source: { kind: "repo", ref: "lib/cpd-chase-shared.ts (PR #44)" } },
      { label: "Overdue list (names, dates)", value: null, source: { kind: "missing", note: "missing from the dry-run list — the PR #44 dry-run output is not saved in the repo" } },
    ],
    ownerEmails: [RAVI, LUKE, MARIO],
    decideBy: null,
    decideByNote: "Not set — no date was given.",
    decideByEditors: [MARTIN, COSMIN],
    consequence: "Learning plans stay unreviewed and the CPD chase keeps flagging them.",
    seedLabel: PREVIEW_SEED_LABEL,
    origin: "CPD chase",
  },
]

// ---------------------------------------------------------------------------
// Converting existing action types into decisions.
// ---------------------------------------------------------------------------

export type Conversion = {
  from: string
  becomes: string
  owners: string[]
  options: string[]
  trigger: string
  triggeredNow: boolean
  note: string
}

/** Shop-wide (site) utilisation is the only recruitment indicator. */
export const HIRE_THRESHOLD_PCT = 80
export const HIRE_WATCH_PCT = 75

export const BOOKSY_SNAPSHOT_21_DEC = {
  source: "Booksy snapshot 21 Dec 2026 (w/c 21 Dec); Time Reservations count (Martin 21 Dec ruling)",
  sites: [
    { site: "Soresby", pct: 90.6, booked: "103h25m", reservations: "36h05m", occupied: "139h30m", available: "153h55m", appointments: 149 },
    { site: "Woodseats", pct: 61.3, booked: "44h20m", reservations: "7h10m", occupied: "51h30m", available: "84h", appointments: 70 },
  ],
  barbersOver80: [
    { name: "Luke (Soresby, outside-shift reservation)", pct: 250.0 },
    { name: "Cosmin", pct: 108.3 },
    { name: "Ravi", pct: 101.2 },
    { name: "Mario", pct: 98.5 },
    { name: "Wendy", pct: 97.0 },
    { name: "Lewis", pct: 90.5 },
    { name: "Alex", pct: 89.2 },
  ],
} as const

export type SiteUtilisation = { readonly site: string; readonly pct: number }

/**
 * Hire call: true only when a SITE (shop-wide) figure reaches the threshold.
 * Takes site rows, not bare numbers, so per-barber figures (which have `name`,
 * not `site`) cannot be passed in. A barber over 80% is a capacity flag only.
 */
export const hireTriggered = (sites: readonly SiteUtilisation[]) => sites.some((s) => s.pct >= HIRE_THRESHOLD_PCT)

export const HIRE_DECISION_FACTS: SupportingFact[] = [
  {
    label: "Hire-call trigger",
    value: `Shop-wide (site) utilisation only: hire call at ${HIRE_THRESHOLD_PCT}% site, watch at ${HIRE_WATCH_PCT}% site. Per-barber utilisation never triggers a hire call.`,
    source: { kind: "stated", by: "Martin", note: "21 Dec 2026 clarification" },
  },
  ...BOOKSY_SNAPSHOT_21_DEC.sites.map(
    (s) =>
      ({
        label: `${s.site} shop-wide utilisation`,
        value: `${s.pct}% ((${s.booked} booked + ${s.reservations} Time Reservations = ${s.occupied}) of ${s.available}, ${s.appointments} appointments)`,
        source: { kind: "stated", by: "Martin", note: BOOKSY_SNAPSHOT_21_DEC.source },
      }) satisfies SupportingFact,
  ),
  {
    label: "Per-barber over 80% (background only — capacity flags, never a hire trigger)",
    value: BOOKSY_SNAPSHOT_21_DEC.barbersOver80.map((b) => `${b.name} ${b.pct}%`).join(", "),
    source: { kind: "stated", by: "Martin", note: BOOKSY_SNAPSHOT_21_DEC.source },
  },
  { label: "Group utilisation in the fact pack", value: null, source: { kind: "missing", note: "fact pack key group.capacity.utilisation is not fed from Booksy yet" } },
]

export const CONVERSIONS: Conversion[] = [
  {
    from: "TaxAssist run approval",
    becomes: "Decision per pay week: approve / hold, with each exception as a sub-question",
    owners: [COSMIN, LUKE],
    options: ["Approve the run", "Hold the run"],
    trigger: "Saturday run saved as pending HR",
    triggeredNow: true,
    note: "Seeded above for w/e 26 Dec.",
  },
  {
    from: "Holiday request approval",
    becomes: "Decision per request: approve / decline, owned by the person's manager",
    owners: ["The requester's manager"],
    options: ["Approve", "Decline"],
    trigger: "Holiday requested",
    triggeredNow: false,
    note: "Not seeded — the brief listed no current request.",
  },
  {
    from: "Pipeline approval",
    becomes: "Decision: approve / amend / reject the pipeline and its wording",
    owners: [LUKE, COSMIN],
    options: ["Approve", "Amend", "Reject"],
    trigger: "Pipeline ready for review",
    triggeredNow: true,
    note: "Seeded above (PR #45).",
  },
  {
    from: "Hire call at 80% shop-wide utilisation",
    becomes: "Decision: hire / don't hire yet, for Cosmin + Luke",
    owners: [COSMIN, LUKE],
    options: ["Start hiring", "Not yet — review next week"],
    trigger: `A site's shop-wide utilisation reaches ${HIRE_THRESHOLD_PCT}% (watch at ${HIRE_WATCH_PCT}%); per-barber figures never trigger it`,
    triggeredNow: hireTriggered(BOOKSY_SNAPSHOT_21_DEC.sites),
    note: "Hire call: Soresby 90.6% shop-wide (booked + Time Reservations) is at or above 80%; it stays above 80% without Luke's outside-shift reservation (84.1%). Woodseats 61.3% is below the 75% watch. Barbers over 80% are capacity flags only, not a hire trigger.",
  },
]
