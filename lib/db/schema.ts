import {
  pgTable,
  text,
  timestamp,
  boolean,
  serial,
  integer,
  numeric,
  date,
  unique,
  jsonb,
  customType,
  bigint,
} from "drizzle-orm/pg-core"

// --- Better Auth required tables -------------------------------------------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").notNull().default(false),
  image: text("image"),
  role: text("role").notNull().default("viewer"),
  // Access capabilities. Company-domain users default to dashboard access;
  // everyone else is a barber (weekly data input only).
  canViewDashboard: boolean("can_view_dashboard").notNull().default(false),
  isBarber: boolean("is_barber").notNull().default(false),
  isTrainingLead: boolean("is_training_lead").notNull().default(false),
  isHrLead: boolean("is_hr_lead").notNull().default(false),
  isSocialMedia: boolean("is_social_media").notNull().default(false),
  // Comma-separated functional-area keys this user leads (e.g. "Capacity,RTB").
  // A lead can manage their own area's RAID log. Generalises the per-flag leads
  // above to all six areas (Capacity, RTB, Subletting, Training, HR, Marketing).
  leadAreas: text("lead_areas").notNull().default(""),
  // When set, the account is suspended: blocked from all access until cleared.
  // Enforced in getAccessUser so every protected surface fails closed.
  suspendedAt: timestamp("suspended_at"),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  updatedAt: timestamp("updatedAt").notNull().defaultNow(),
})

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expiresAt").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  updatedAt: timestamp("updatedAt").notNull().defaultNow(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
})

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
  refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  updatedAt: timestamp("updatedAt").notNull().defaultNow(),
})

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow(),
  updatedAt: timestamp("updatedAt").defaultNow(),
})

// --- LTZ Group governance tables -------------------------------------------

export const sites = pgTable("sites", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  location: text("location").notNull(),
  brand: text("brand").notNull().default("Less Than Zero"),
  region: text("region"),
  managerName: text("manager_name"),
  // Confirmed staff headcount for the site (editable on the site record).
  headcount: integer("headcount").notNull().default(0),
  openedDate: date("opened_date"),
  monthlyTarget: numeric("monthly_target").notNull().default("0"),
  rag: text("rag").notNull().default("green"),
  // Site type drives which capacity KPIs apply.
  siteType: text("site_type").notNull().default("barbershop"), // barbershop | training
  // Barbershop CAPACITY: the most barbers the site could ever support.
  chairCapacity: integer("chair_capacity").notNull().default(0),
  // Physical chairs installed at the site (between capacity and barbers).
  chairs: integer("chairs").notNull().default(0),
  // Weekly Revenue-To-Business assumption per barber (£).
  rtbPerBarber: numeric("rtb_per_barber").notNull().default("500"),
  // Training capacity: weekly private learners and apprentices.
  learnerCapacity: integer("learner_capacity").notNull().default(0),
  apprenticeCapacity: integer("apprentice_capacity").notNull().default(0),
  // Max barbers allowed on approved holiday at the SAME time. Any request that
  // would exceed this for overlapping dates is auto-declined. Soresby = 2,
  // Cavendish / Woodseats / Academy = 1.
  holidayCap: integer("holiday_cap").notNull().default(1),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const barbers = pgTable("barbers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  siteId: integer("site_id").notNull(),
  role: text("role").notNull().default("Barber"),
  targetRevenuePerDay: numeric("target_revenue_per_day").notNull().default("250"),
  targetWeekly: numeric("target_weekly").notNull().default("800"),
  active: boolean("active").notNull().default(true),
  // Profit-split: the barber's % share of their takings (business takes the
  // remainder). Set/confirmed by Martin or Cosmin in the secure Split area
  // once a barber has loaded their first week of data, then reviewed weekly.
  // Null = not yet set (falls back to the group default).
  barberPct: numeric("barber_pct"),
  splitSetBy: text("split_set_by"),
  splitSetAt: timestamp("split_set_at"),
  // Per-barber weekly cap on how much RTB (house rent) may be taken from CARD.
  // Anything above the cap is driven onto cash (see lib/rtb.ts). Default £160.
  cardRtbCap: numeric("card_rtb_cap").notNull().default("160"),
  // Discrepancy-detection thresholds (lib/discrepancies.ts). Null = use the
  // system default. swingThresholdPct: ± % vs trailing average that trips a
  // "big swing" flag. expectedWorkingDays: days expected for a "full" week.
  swingThresholdPct: numeric("swing_threshold_pct"),
  expectedWorkingDays: integer("expected_working_days"),
  // --- Team Area: links + HR profile -----------------------------------
  // Links this operational barber record to their Better Auth login account,
  // so a logged-in barber sees only their own self-service data. Null until an
  // admin links them in the Team Area.
  userId: text("user_id"),
  // The user account of the manager who runs this barber's monthly 1-2-1s.
  managerUserId: text("manager_user_id"),
  // Apprentices are tracked against a 3-month "cutting + earning revenue" gate.
  isApprentice: boolean("is_apprentice").notNull().default(false),
  // Employment start date (drives apprentice 3-month gate + service length).
  startDate: date("start_date"),
  // Non-apprentice holiday allowance in days: 28 is *suggested only, NOT a statutory entitlement in this app.
  holidayAllowance: integer("holiday_allowance").notNull().default(28),
  // Minimum-wage screening inputs (age band + apprentice first-year rule).
  // Owner-only to edit, on the Pay Rates screen.
  dateOfBirth: date("date_of_birth"),
  apprenticeStartDate: date("apprentice_start_date"),
  // Last day of employment. Days after it count as "not employed" in weekly
  // hours, and any unpaid wages stay owed after they leave.
  leavingDate: date("leaving_date"),
  // Personal contact details the employee keeps up to date themselves in the
  // Team Area. HR is emailed whenever they change.
  phone: text("phone"),
  homeAddress: text("home_address"),
  emergencyContactName: text("emergency_contact_name"),
  emergencyContactPhone: text("emergency_contact_phone"),
  detailsUpdatedAt: timestamp("details_updated_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Hourly pay rates for employed staff, set by the owners (Martin & Cosmin).
// Effective-dated and append-only: a change adds a new row from its start date
// so past weeks keep the rate that applied at the time.
export const barberPayRates = pgTable("barber_pay_rates", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  hourlyRate: numeric("hourly_rate").notNull(),
  // Contracted hours per week; with the rate this gives the weekly wage.
  contractedHours: numeric("contracted_hours"),
  effectiveFrom: date("effective_from").notNull(),
  reason: text("reason"),
  setByUserId: text("set_by_user_id").notNull(),
  setByName: text("set_by_name").notNull(),
  // The employee's own confirmation of these pay terms from their Team Area.
  acknowledgedAt: timestamp("acknowledged_at"),
  acknowledgedByUserId: text("acknowledged_by_user_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Minimum hourly wage per band (see lib/pay-shared.ts), set by HR. Effective-
// dated like pay rates so April increases can be entered in advance.
export const minimumWageRates = pgTable("minimum_wage_rates", {
  id: serial("id").primaryKey(),
  band: text("band").notNull(),
  hourlyRate: numeric("hourly_rate").notNull(),
  effectiveFrom: date("effective_from").notNull(),
  reason: text("reason"),
  setByUserId: text("set_by_user_id").notNull(),
  setByName: text("set_by_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// External staff tools shown on the front screen (/start). min_level is
// "team" | "manager" | "admin"; edited in Admin → Staff links.
export const staffLinks = pgTable("staff_links", {
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  url: text("url").notNull(),
  description: text("description"),
  sortOrder: integer("sort_order").notNull().default(0),
  enabled: boolean("enabled").notNull().default(true),
  minLevel: text("min_level").notNull().default("team"),
  updatedByName: text("updated_by_name"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// Weekly barber takings (Saturday-to-Saturday). The core operating data.
export const weeklyTakings = pgTable(
  "weekly_takings",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    siteId: integer("site_id").notNull(),
    weekEnding: date("week_ending").notNull(),
    total: numeric("total").notNull().default("0"),
    cash: numeric("cash").notNull().default("0"),
    card: numeric("card").notNull().default("0"),
    cashRent: numeric("cash_rent").notNull().default("0"),
    cardRent: numeric("card_rent").notNull().default("0"),
    // Tips: 100% the barber's, NO split/RTB taken. Rolled into the barber's
    // weekly take-home total only, never into revenue or rent.
    tips: numeric("tips").notNull().default("0"),
    // No-shows logged this week but NOT yet confirmed paid by the manager at
    // sign-off. Tracked for visibility; excluded from revenue/split/RTB until
    // confirmed paid (then they move into card).
    unconfirmedNoShows: numeric("unconfirmed_no_shows").notNull().default("0"),
    // Retail: total selling price of products sold (100% to the business, NOT
    // part of the RTB split) + the number of items sold. The barber earns a
    // flat £2.50 commission per item (see RETAIL_COMMISSION_PER_ITEM), tracked
    // apart from revenue like tips.
    retailSales: numeric("retail_sales").notNull().default("0"),
    retailItems: integer("retail_items").notNull().default(0),
    manager: text("manager").notNull().default(""),
    transferCompleted: boolean("transfer_completed").notNull().default(true),
    comments: text("comments"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => ({
    key: unique("weekly_takings_barber_week").on(t.barberId, t.weekEnding),
  }),
)

// Per-barber, per-DAY takings. Barbers log each day's cash + card total (via a
// separate entry app that POSTs into /api/ingest/daily-takings). This app
// tallies the days into the weekly_takings rollup and computes RTB from the
// split (lib/rtb.ts). One row per barber per date (re-sends upsert).
export const dailyTakings = pgTable(
  "daily_takings",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    siteId: integer("site_id").notNull(),
    date: date("date").notNull(),
    cash: numeric("cash").notNull().default("0"),
    card: numeric("card").notNull().default("0"),
    // Tips (100% barber, no split/RTB) + no-shows logged but not yet confirmed
    // paid. Both derived from the day's line entries; kept out of cash/card so
    // the RTB engine only ever sees confirmed revenue.
    tips: numeric("tips").notNull().default("0"),
    unconfirmedNoShows: numeric("unconfirmed_no_shows").notNull().default("0"),
    // Retail product sales (selling price total → business, NOT split) + item
    // count. Barber earns a flat £2.50/item commission, tracked apart like tips.
    retailSales: numeric("retail_sales").notNull().default("0"),
    retailItems: integer("retail_items").notNull().default(0),
    // Where the row came from (entry app, manual admin, import, ...).
    source: text("source").notNull().default("entry-app"),
    // The authenticated user who entered it (the barber, via the entry app).
    enteredByUserId: text("entered_by_user_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    key: unique("daily_takings_barber_date").on(t.barberId, t.date),
  }),
)

// One row per haircut. Barbers add a line as each cut is paid; the day's lines
// are summed (by method) into the daily_takings row, which in turn drives the
// weekly rollup + RTB. Lines are only editable for the current day.
export const takingsLineEntries = pgTable("takings_line_entries", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  siteId: integer("site_id").notNull(),
  date: date("date").notNull(),
  amount: numeric("amount").notNull().default("0"),
  method: text("method").notNull().default("cash"), // 'cash' | 'card'
  // What this line represents: a normal paid cut, a no-show fee, a tip, or a
  // retail product sale.
  kind: text("kind").notNull().default("cut"), // 'cut' | 'no_show' | 'tip' | 'retail'
  // For no-shows only: null = awaiting the manager's weekly sign-off decision;
  // true = confirmed paid (auto-charged) → becomes card revenue + normal split;
  // false = not paid → stays £0, no split, no RTB.
  noShowPaid: boolean("no_show_paid"),
  enteredByUserId: text("entered_by_user_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Weekly functional-leader confirmation of each site's details.
// Mario's weekly sign-off that all social/marketing activity (every site + HR
// + Training) has been reviewed. One row per week-ending. Entering figures is
// separate from confirming them, mirroring the site/training confirmation flow.
export const marketingConfirmations = pgTable("marketing_confirmations", {
  id: serial("id").primaryKey(),
  weekEnding: date("week_ending").notNull().unique(),
  confirmed: boolean("confirmed").notNull().default(false),
  confirmedBy: text("confirmed_by"),
  confirmedByName: text("confirmed_by_name"),
  notes: text("notes"),
  confirmedAt: timestamp("confirmed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const siteConfirmations = pgTable("site_confirmations", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull(),
  weekEnding: date("week_ending").notNull(),
  confirmed: boolean("confirmed").notNull().default(false),
  confirmedBy: text("confirmed_by"),
  confirmedRole: text("confirmed_role"),
  siteNameConfirmed: text("site_name_confirmed"),
  locationConfirmed: text("location_confirmed"),
  brandConfirmed: text("brand_confirmed"),
  managerConfirmed: text("manager_confirmed"),
  headcountConfirmed: integer("headcount_confirmed"),
  notes: text("notes"),
  // Manager's per-barber, per-flag accept/refuse decisions on takings/RTB
  // discrepancies at sign-off. Shape: { [barberId]: { [flagKind]: "accepted"
  // | "refused" } }. Null until a confirmation with flags is saved.
  discrepancyState: jsonb("discrepancy_state"),
  confirmedAt: timestamp("confirmed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const revenueEntries = pgTable("revenue_entries", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  siteId: integer("site_id").notNull(),
  entryDate: date("entry_date").notNull(),
  revenue: numeric("revenue").notNull().default("0"),
  servicesCount: integer("services_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const kpis = pgTable("kpis", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  functionArea: text("function_area").notNull(),
  unit: text("unit").notNull().default(""),
  greenThreshold: numeric("green_threshold"),
  amberThreshold: numeric("amber_threshold"),
  direction: text("direction").notNull().default("higher_better"),
  frequency: text("frequency").notNull().default("Weekly"),
  ownerRole: text("owner_role").notNull(),
  // Single named accountable owner for the KPI (in addition to the role).
  ownerName: text("owner_name").notNull().default(""),
  escalationRule: text("escalation_rule"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const kpiValues = pgTable("kpi_values", {
  id: serial("id").primaryKey(),
  kpiId: integer("kpi_id").notNull(),
  siteId: integer("site_id"),
  // Optional brand scope. Per-brand KPIs (e.g. Marketing & Social) store one
  // row per brand per week; group-level KPIs leave this null.
  brand: text("brand"),
  period: text("period").notNull(),
  value: numeric("value").notNull().default("0"),
  rag: text("rag").notNull().default("green"),
  commentary: text("commentary"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const actions = pgTable("actions", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  functionArea: text("function_area").notNull(),
  // RAID log classification: 'Risk' (potential threat), 'Issue' (current
  // problem) or 'Action' (task). All three roll up by RAG to the dashboard.
  entryType: text("entry_type").notNull().default("Action"),
  siteId: integer("site_id"),
  owner: text("owner").notNull(),
  // Optional link to the responsible user account (the assigned owner). Risks
  // assigned to an owner feed Cosmin's weekly operational meeting view.
  ownerUserId: text("owner_user_id"),
  // The user who raised the entry (area lead or owner).
  createdByUserId: text("created_by_user_id"),
  priority: text("priority").notNull().default("Medium"),
  status: text("status").notNull().default("Open"),
  // Stored RAG. With auto-RAG this is treated as a cached/last value; the
  // effective colour is computed unless `ragOverride` pins it manually.
  rag: text("rag").notNull().default("amber"),
  // Manual RAG pin. NULL = auto-calculate from age, priority, KPI and the 5x5
  // (Strategy) rule. A value ('red'|'amber'|'green') forces that colour.
  ragOverride: text("rag_override"),
  dueDate: date("due_date"),
  escalated: boolean("escalated").notNull().default(false),
  // Auto-escalation tracking. `escalatedAt` is set when an action is escalated
  // (manually or by the auto-escalation engine); `autoEscalated` marks engine-
  // driven escalations; `escalationReason` records why.
  escalatedAt: timestamp("escalated_at"),
  escalationReason: text("escalation_reason"),
  autoEscalated: boolean("auto_escalated").notNull().default(false),
  // Flags this action as a risk for the weekly operational meeting register.
  isRisk: boolean("is_risk").notNull().default(false),
  // Stage 5 enforcement. escalationLevel: 0 none, 1 functional lead (>7d
  // overdue), 2 CEO (>14d overdue). lastChasedAt = last reminder/escalation sent.
  escalationLevel: integer("escalation_level").notNull().default(0),
  lastChasedAt: timestamp("last_chased_at"),
  nextReviewDate: date("next_review_date"),
  // Possible duplicate flagged for a human merge decision. Never auto-deleted.
  duplicateOfId: integer("duplicate_of_id"),
  // Closed-loop (22 Dec 2026, scripts/closed-loop-actions.sql): joint owners,
  // an external reference (e.g. police/Action Fraud number), a checklist and
  // the instruction the action came from (e.g. "Email from Martin, 21 Dec").
  coOwnerUserIds: text("co_owner_user_ids").array().notNull().default([]),
  externalReference: text("external_reference"),
  checklist: jsonb("checklist").$type<{ label: string; done: boolean; doneBy?: string | null; doneAt?: string | null }[]>().notNull().default([]),
  sourceNote: text("source_note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// Weekly subletting income (e.g. chair/room rent) per site. Used for the
// Cavendish subletting KPI: target £950/week, anything below is red and
// triggers a quarterly review action.
export const sublettingTakings = pgTable("subletting_takings", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull(),
  weekEnding: date("week_ending").notNull(),
  amount: numeric("amount").notNull().default("0"),
  // Weekly target for this site's subletting income.
  target: numeric("target").notNull().default("950"),
  recordedBy: text("recorded_by"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Weekly training throughput for academy sites. Targets come from the site's
// learnerCapacity / apprenticeCapacity; below either is red.
export const trainingWeeks = pgTable("training_weeks", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull(),
  weekEnding: date("week_ending").notNull(),
  privateLearners: integer("private_learners").notNull().default(0),
  apprentices: integer("apprentices").notNull().default(0),
  recordedBy: text("recorded_by"),
  notes: text("notes"),
  // Explicit weekly confirmation for the training site (entering figures is
  // separate from confirming them). Drives the outstanding/escalation flow.
  confirmed: boolean("confirmed").notNull().default(false),
  confirmedBy: text("confirmed_by"),
  confirmedAt: timestamp("confirmed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  })

// Weekly board pack: AI analysis + leadership narratives + send status. One
// row per week-ending. Drives the Saturday reporting workflow.
export const weeklyReports = pgTable("weekly_reports", {
  id: serial("id").primaryKey(),
  weekEnding: date("week_ending").notNull().unique(),
  overallRag: text("overall_rag"),
  overallPct: integer("overall_pct"),
  // Structured snapshot of every area's RAG/score at analysis time (JSON).
  snapshot: text("snapshot"),
  // AI week-on-week analysis (improving / static / declining per KPI area).
  aiAnalysis: text("ai_analysis"),
  // Narrative supplied by Cosmin (COO) at the 7pm step.
  cosminNarrative: text("cosmin_narrative"),
  cosminNarrativeAt: timestamp("cosmin_narrative_at"),
  // Martin's (CEO) response at the 8:30pm step.
  martinResponse: text("martin_response"),
  martinResponseAt: timestamp("martin_response_at"),
  // Workflow timestamps.
  remindersSentAt: timestamp("reminders_sent_at"),
  // 18:00 leadership "who hasn't submitted yet" alert.
  submissionAlertSentAt: timestamp("submission_alert_sent_at"),
  // 18:00 urgent "confirm/submit your outstanding items" prompt to the
  // responsible site manager / area lead.
  confirmPromptSentAt: timestamp("confirm_prompt_sent_at"),
  // 19:00 escalation to owners for anything still outstanding an hour later.
  confirmEscalatedAt: timestamp("confirm_escalated_at"),
  // Weekly AI "strategic coach" systemic-issue analysis of the RAID log.
  raidAiSentAt: timestamp("raid_ai_sent_at"),
  analysisRunAt: timestamp("analysis_run_at"),
  reportSentAt: timestamp("report_sent_at"),
  // Event-driven cadence (process-, not time-, gated). Marker for when all
  // collection/confirmation was first complete (stage 1 gate).
  collectionCompleteAt: timestamp("collection_complete_at"),
  // Final AI "wrap-around" synthesis folding the upfront analysis + COO
  // narrative + CEO response, generated just before the board report.
  finalAnalysis: text("final_analysis"),
  finalAnalysisAt: timestamp("final_analysis_at"),
  // Chase bookkeeping for the orchestrator (mirrors discrepancy_state jsonb):
  // { narrativeRequestedAt, narrativeLastChaseAt, narrativeEscalatedAt,
  //   responseRequestedAt, responseLastChaseAt, responseEscalatedAt }.
  cadenceState: jsonb("cadence_state"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Audit log of every outbound email the system sends.
export const emailLog = pgTable("email_log", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull(), // reminder | narrative_request | board_report
  recipient: text("recipient").notNull(),
  subject: text("subject").notNull(),
  weekEnding: date("week_ending"),
  status: text("status").notNull().default("sent"), // sent | failed
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// --- Governance: Decision Register -----------------------------------------
// Completes the RAID model (Risk/Issue/Action live in the actions table; this
// is the D). Records what was decided, by whom, when and why.
export const decisions = pgTable("decisions", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  context: text("context"),
  decision: text("decision").notNull(),
  rationale: text("rationale"),
  functionArea: text("function_area").notNull(),
  siteId: integer("site_id"),
  decidedBy: text("decided_by").notNull(),
  decidedByUserId: text("decided_by_user_id"),
  createdByUserId: text("created_by_user_id"),
  status: text("status").notNull().default("Active"), // Pending | Active | Superseded | Reversed
  reviewDate: date("review_date"),
  // Stage 5: decisions needed. A Pending decision has an owner and a
  // decision-by date; the outcome is written when it's decided.
  ownerUserId: text("owner_user_id"),
  decisionBy: date("decision_by"),
  outcome: text("outcome"),
  sourceActionId: integer("source_action_id"),
  decidedOn: date("decided_on").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// --- Recruitment funnel (end-to-end) ---------------------------------------
// Tracks a candidate from first contact through to hire. Stages:
// Contacted -> Interview -> Offer -> Hired (or Rejected/Withdrawn via status).
export const recruitmentCandidates = pgTable("recruitment_candidates", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role").notNull().default("Barber"),
  siteId: integer("site_id"),
  source: text("source"),
  stage: text("stage").notNull().default("Contacted"), // Contacted | Interview | Offer | Hired
  status: text("status").notNull().default("Active"), // Active | Rejected | Withdrawn
  ownerUserId: text("owner_user_id"),
  contactedOn: date("contacted_on").notNull().defaultNow(),
  interviewOn: date("interview_on"),
  offerOn: date("offer_on"),
  hiredOn: date("hired_on"),
  lastFollowUpOn: date("last_follow_up_on"),
  followUpCount: integer("follow_up_count").notNull().default(0),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// --- Training funnel (end-to-end) ------------------------------------------
// Tracks an academy learner from enquiry to placement. Stages:
// Enquiry -> Enrolled -> Completed -> Placed (into a chair).
export const trainingLearners = pgTable("training_learners", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  program: text("program").notNull().default("Academy"),
  siteId: integer("site_id"),
  stage: text("stage").notNull().default("Enquiry"), // Enquiry | Enrolled | Completed | Placed
  status: text("status").notNull().default("Active"), // Active | Dropped
  ownerUserId: text("owner_user_id"),
  enquiryOn: date("enquiry_on").notNull().defaultNow(),
  enrolledOn: date("enrolled_on"),
  completedOn: date("completed_on"),
  placedOn: date("placed_on"),
  placedSiteId: integer("placed_site_id"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// --- Behaviour / activity tracking -----------------------------------------
// Leading indicators (effort), as opposed to outcomes. e.g. posts made,
// recruitment contacts, follow-ups, interviews booked. One row per
// area+type+site+week.
export const activityLog = pgTable("activity_log", {
  id: serial("id").primaryKey(),
  functionArea: text("function_area").notNull(),
  activityType: text("activity_type").notNull(),
  siteId: integer("site_id"),
  userId: text("user_id"),
  weekEnding: date("week_ending").notNull(),
  count: integer("count").notNull().default(0),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// --- Team Area: HR self-service --------------------------------------------
// Holiday + sickness records for a barber. `kind` distinguishes the two so we
// can run separate KPIs: holiday counts down from the 28-day allowance;
// sickness days accumulate (0-4 green / 5 amber / 6+ red).
export const leaveRequests = pgTable("leave_requests", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  kind: text("kind").notNull().default("holiday"), // holiday | sickness
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  days: integer("days").notNull().default(1),
  // holiday: Pending | Approved | Declined; sickness is logged as Recorded.
  status: text("status").notNull().default("Pending"),
  reason: text("reason"),
  // Calendar year the days count against (for holiday allowance + sickness KPI).
  leaveYear: integer("leave_year").notNull(),
  requestedByUserId: text("requested_by_user_id"),
  decidedByUserId: text("decided_by_user_id"),
  decidedAt: timestamp("decided_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // Shared company Google Calendar sync. Approved holiday + recorded sickness
  // are mirrored as all-day events on the LTZ calendar (barber invited as an
  // attendee). Null until synced; cleared if a holiday is later declined.
  googleEventId: text("google_event_id"),
  calendarSyncedAt: timestamp("calendar_synced_at"),
})

// Monthly 1-2-1 between a barber and their assigned manager. Auto-scheduled
// once a month; `.ics` invite emailed to barber + manager on creation.
export const oneToOnes = pgTable("one_to_ones", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  managerUserId: text("manager_user_id"),
  scheduledFor: timestamp("scheduled_for").notNull(),
  status: text("status").notNull().default("Scheduled"), // Scheduled | Completed | Missed
  autoScheduled: boolean("auto_scheduled").notNull().default(true),
  inviteSentAt: timestamp("invite_sent_at"),
  completedAt: timestamp("completed_at"),
  notes: text("notes"),
  // Google Calendar sync: the event id on the shared calendar, plus the latest
  // RSVP response read back from Google for each attendee.
  googleEventId: text("google_event_id"),
  calendarSyncedAt: timestamp("calendar_synced_at"),
  barberResponse: text("barber_response").notNull().default("needsAction"), // needsAction | accepted | declined | tentative
  managerResponse: text("manager_response").notNull().default("needsAction"),
  rsvpSyncedAt: timestamp("rsvp_synced_at"),
  // --- Structured monthly 1-2-1 (drives PBC + L&D review) ------------------
  // YYYY-MM derived from scheduledFor; links this 1-2-1 to a PBC period.
  period: text("period"),
  templateVersion: integer("template_version"),
  // The barber's pre-1-2-1 answers. Also holds their self-scored PBC
  // (selfPerformance/selfBehaviours/selfContribution + reasons) for the
  // two-stage self-then-manager scoring flow.
  selfPrep: jsonb("self_prep"),
  // The manager's answers, incl. their reason where their score differs from
  // the barber's self-score.
  managerAnswers: jsonb("manager_answers"),
  summary: text("summary"),
  actions: text("actions"),
  // Manager's provisional PBC scores captured on this 1-2-1 (1 best - 5 lowest).
  pbcPerformance: integer("pbc_performance"),
  pbcBehaviours: integer("pbc_behaviours"),
  pbcContribution: integer("pbc_contribution"),
  // AI-generated PBC analysis (from the 360 + self-prep + KPIs) that pre-fills
  // the manager's scores. Shape: { performance, behaviours, contribution,
  // overall, rationale, lowConfidence, model, generatedAt }. Manager can override.
  aiPbc: jsonb("ai_pbc"),
  // When it must be completed by; drives reminder + overdue escalation (once).
  dueOn: date("due_on"),
  reminderSentAt: timestamp("reminder_sent_at"),
  overdueEscalatedAt: timestamp("overdue_escalated_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// 360 review cycle — one per monthly 1-2-1 period (join cycle <-> 1-2-1 on
// barberId + period, e.g. "2026-07"). The barber nominates 5 reviewers; each
// nominee is tracked to completion in three_sixty_nominees, and their scored
// feedback lands in three_sixty_responses. The 360 gates the 1-2-1: once enough
// responses are in, the 1-2-1 becomes ready and the AI PBC analysis runs.
export const threeSixtyCycles = pgTable("three_sixty_cycles", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  // Period label, e.g. "2026-H1".
  period: text("period").notNull(),
  openedOn: date("opened_on").notNull().defaultNow(),
  dueOn: date("due_on").notNull(),
  status: text("status").notNull().default("Open"), // Open | Complete
  inviteSentAt: timestamp("invite_sent_at"),
  completedAt: timestamp("completed_at"),
  // Google Calendar sync: an all-day milestone event on the shared calendar
  // marking the 360 due date, for leadership visibility.
  googleEventId: text("google_event_id"),
  calendarSyncedAt: timestamp("calendar_synced_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const threeSixtyNominees = pgTable("three_sixty_nominees", {
  id: serial("id").primaryKey(),
  cycleId: integer("cycle_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  status: text("status").notNull().default("Invited"), // Invited | Completed
  // Tokenised link the reviewer uses to submit feedback at /360/[token].
  token: text("token"),
  invitedAt: timestamp("invited_at"),
  remindedAt: timestamp("reminded_at"),
  respondedAt: timestamp("responded_at"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Scored 360 feedback from a single reviewer. Feeds the AI PBC analysis.
export const threeSixtyResponses = pgTable("three_sixty_responses", {
  id: serial("id").primaryKey(),
  cycleId: integer("cycle_id").notNull(),
  templateVersion: integer("template_version"),
  performance: integer("performance"), // 1-5
  behaviours: integer("behaviours"), // 1-5
  contribution: integer("contribution"), // 1-5
  relationship: text("relationship"), // how the reviewer works with the barber
  strengths: text("strengths"),
  improvements: text("improvements"),
  submittedAt: timestamp("submitted_at").notNull().defaultNow(),
})

// Durable log of missed accountability items. We send a SINGLE reminder for
// things like an overdue 1-2-1 (no repeated nagging); if the deadline passes
// unresolved we record the miss here so it survives even after the underlying
// record changes, and feed the count into the PBC compliance signals. Unique on
// (kind, ref, user, barber) so logging the same miss twice is a no-op.
export const accountabilityEvents = pgTable("accountability_events", {
  id: serial("id").primaryKey(),
  userId: text("user_id"),
  barberId: integer("barber_id"),
  kind: text("kind").notNull(), // '1-2-1' | '360-nomination' | 'action' | ...
  ref: text("ref").notNull(), // stable identifier of the thing that was missed
  period: text("period"),
  detail: text("detail"),
  remindedAt: timestamp("reminded_at").notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// --- Strategic roadmap -----------------------------------------------------
// The 5x5 plan made explicit: time-phased milestones, the editable financial
// assumptions that flow from it (academy economics, tax, dividend policy),
// and the leadership salary schedule. lib/roadmap.ts reads these to build the
// projection that the dashboard and other surfaces reference.

// Editable key/value assumptions driving the projection. `isPlaceholder`
// flags figures (e.g. dividend %) that are indicative until finalised.
export const planAssumptions = pgTable("plan_assumptions", {
  key: text("key").primaryKey(),
  value: numeric("value").notNull(),
  label: text("label").notNull(),
  unit: text("unit").notNull().default("number"), // number | gbp | pct | year | months
  description: text("description"),
  isPlaceholder: boolean("is_placeholder").notNull().default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// Board & director salary schedule. Performance-gated, commencing 2027.
export const leadershipSalaries = pgTable("leadership_salaries", {
  id: serial("id").primaryKey(),
  role: text("role").notNull(),
  holder: text("holder"),
  annualSalary: numeric("annual_salary").notNull().default("0"),
  shareClass: text("share_class"), // A | B | C | D
  startDate: date("start_date").notNull().default("2027-01-01"),
  performanceGated: boolean("performance_gated").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Editable per-opening headcount for the planned opening pipeline. The base
// OPENING_SCHEDULE (lib/plan.ts) defaults every site to 1 manager / 4 barbers /
// 1 apprentice, but real headcount depends on the size of the unit rented, so
// these rows override the defaults per opening (keyed by location+year+month).
export const openingRoleOverrides = pgTable(
  "opening_role_overrides",
  {
    id: serial("id").primaryKey(),
    location: text("location").notNull(),
    targetYear: integer("target_year").notNull(),
    targetMonth: integer("target_month").notNull(),
    managerCount: integer("manager_count").notNull().default(1),
    barberCount: integer("barber_count").notNull().default(4),
    apprenticeCount: integer("apprentice_count").notNull().default(1),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => ({
    key: unique("opening_role_overrides_key").on(t.location, t.targetYear, t.targetMonth),
  }),
)

// Time-phased milestones: shop openings, governance and finance events.
export const roadmapMilestones = pgTable("roadmap_milestones", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  detail: text("detail"),
  category: text("category").notNull().default("Expansion"), // Expansion | Governance | Finance | Milestone
  targetYear: integer("target_year").notNull(),
  targetMonth: integer("target_month"),
  status: text("status").notNull().default("Planned"), // Planned | In progress | Done | At risk
  brand: text("brand"), // Mid | Youth | Elite
  location: text("location"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Jobs board: vacancies advertised to staff and (optionally) externally.
// Postings can be created manually by dashboard users or auto-suggested from
// the HR & growth requirements (role gaps + opening pipeline) then confirmed.
export const jobPostings = pgTable("job_postings", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  siteId: integer("site_id"), // optional link to an existing site
  location: text("location"),
  brand: text("brand"), // Mid | Youth | Elite
  role: text("role"), // Manager | Barber | Apprentice | etc.
  description: text("description"),
  // Optional manually-edited advert copy. When null/empty the advert is
  // auto-generated from the posting fields; once edited it overrides that.
  advertText: text("advert_text"),
  employmentType: text("employment_type").notNull().default("Full-time"),
  status: text("status").notNull().default("open"), // open | closed | filled
  finderBonus: numeric("finder_bonus").notNull().default("0"),
  source: text("source").notNull().default("manual"), // manual | gap | pipeline
  sourceKey: text("source_key"), // dedupe key for auto-suggested postings
  createdByUserId: text("created_by_user_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  closedAt: timestamp("closed_at"),
})

// Referrals against a posting, with finder bonus tracking.
export const jobReferrals = pgTable("job_referrals", {
  id: serial("id").primaryKey(),
  jobId: integer("job_id").notNull(),
  candidateName: text("candidate_name").notNull(),
  candidateContact: text("candidate_contact"),
  note: text("note"),
  finderUserId: text("finder_user_id"),
  finderName: text("finder_name"),
  status: text("status").notNull().default("submitted"), // submitted | interviewing | hired | rejected
  bonusStatus: text("bonus_status").notNull().default("pending"), // pending | approved | paid | void
  bonusAmount: numeric("bonus_amount"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// --- L&D: catalogue, plans, PBC --------------------------------------------

// Manually-populated course/qualification catalogue.
export const courses = pgTable("courses", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  provider: text("provider"),
  category: text("category"),
  delivery: text("delivery"),
  durationNote: text("duration_note"),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Which courses are required/recommended for a canonical ladder role
// (the "prerequisites for a job").
export const courseRoleReqs = pgTable(
  "course_role_reqs",
  {
    id: serial("id").primaryKey(),
    courseId: integer("course_id").notNull(),
    role: text("role").notNull(),
    requirement: text("requirement").notNull().default("required"), // required | recommended
  },
  (t) => ({
    key: unique("course_role_reqs_key").on(t.courseId, t.role),
  }),
)

// Free-text gates required to be considered for a role.
export const roleGates = pgTable("role_gates", {
  id: serial("id").primaryKey(),
  role: text("role").notNull(),
  requirement: text("requirement").notNull(),
  sort: integer("sort").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// One development plan per barber.
export const learningPlans = pgTable("learning_plans", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull().unique(),
  targetRole: text("target_role"),
  aspiration: text("aspiration"),
  lastReviewedAt: timestamp("last_reviewed_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const learningPlanItems = pgTable("learning_plan_items", {
  id: serial("id").primaryKey(),
  planId: integer("plan_id").notNull(),
  courseId: integer("course_id"),
  title: text("title"),
  status: text("status").notNull().default("planned"), // planned | in_progress | complete
  targetDate: date("target_date"),
  completedOn: date("completed_on"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Monthly PBC rating (Performance / Behaviours / Contribution), 1 best - 5 lowest.
// One row per barber per period. Manager scores; barber self-scores live on the
// linked one_to_ones.self_prep for the two-stage flow.
export const pbcRatings = pgTable(
  "pbc_ratings",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    period: text("period").notNull(), // YYYY-MM
    performance: integer("performance"),
    behaviours: integer("behaviours"),
    contribution: integer("contribution"),
    overall: integer("overall"),
    ratedBy: text("rated_by"),
    ratedByName: text("rated_by_name"),
    comment: text("comment"),
    oneToOneId: integer("one_to_one_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    key: unique("pbc_ratings_barber_period").on(t.barberId, t.period),
  }),
)

// Per-communication on/off toggles, controlled from /admin/comms. A missing
// row means the channel is ENABLED (default on), so the app behaves normally
// until an owner explicitly pauses a channel.
export const commSettings = pgTable("comm_settings", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedByUserId: text("updated_by_user_id"),
})

// Apprentice rota. A repeating Sunday–Saturday pattern, effective-dated so a
// permanent change starts from a date without rewriting past weeks. `days` is
// 7 entries (0 = Sunday), each {start,end} "HH:MM" or null for a day off.
export const apprenticeRotaPatterns = pgTable(
  "apprentice_rota_patterns",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    days: jsonb("days").$type<({ start: string; end: string } | null)[]>().notNull(),
    note: text("note"),
    shortNotice: boolean("short_notice").notNull().default(false),
    setByUserId: text("set_by_user_id").notNull(),
    setByName: text("set_by_name").notNull(),
    acknowledgedAt: timestamp("acknowledged_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [unique("apprentice_rota_patterns_barber_from").on(t.barberId, t.effectiveFrom)],
)

// A temporary change to one date of an apprentice's rota (different hours, or
// a day off). Wins over the repeating pattern for that date only.
export const apprenticeRotaChanges = pgTable(
  "apprentice_rota_changes",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    date: date("date").notNull(),
    startTime: text("start_time"),
    endTime: text("end_time"),
    reason: text("reason").notNull(),
    shortNotice: boolean("short_notice").notNull().default(false),
    setByUserId: text("set_by_user_id").notNull(),
    setByName: text("set_by_name").notNull(),
    acknowledgedAt: timestamp("acknowledged_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [unique("apprentice_rota_changes_barber_date").on(t.barberId, t.date)],
)

// Stage 04: the hours an apprentice actually worked in one Sunday–Saturday
// week. Pre-filled from the rota, edited by their manager, then confirmed
// (locked). HR can reopen a confirmed week with a reason. `days` holds 7
// entries (Sunday first) — see HoursDay in lib/hours-shared.ts.
export const apprenticeWeeklyHours = pgTable(
  "apprentice_weekly_hours",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    weekEnding: date("week_ending").notNull(),
    days: jsonb("days").$type<unknown[]>().notNull(),
    workedMins: integer("worked_mins").notNull().default(0),
    holidayMins: integer("holiday_mins").notNull().default(0),
    paidMins: integer("paid_mins").notNull().default(0),
    rotaPaidMins: integer("rota_paid_mins").notNull().default(0),
    contractedMins: integer("contracted_mins"),
    overtimeMins: integer("overtime_mins").notNull().default(0),
    status: text("status").notNull().default("draft"), // draft | confirmed
    note: text("note"),
    recordedByUserId: text("recorded_by_user_id").notNull(),
    recordedByName: text("recorded_by_name").notNull(),
    confirmedAt: timestamp("confirmed_at"),
    confirmedByUserId: text("confirmed_by_user_id"),
    confirmedByName: text("confirmed_by_name"),
    reopenedAt: timestamp("reopened_at"),
    reopenedByName: text("reopened_by_name"),
    reopenReason: text("reopen_reason"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("apprentice_weekly_hours_barber_week").on(t.barberId, t.weekEnding)],
)

// Stage 05: the wage owed for one confirmed week, priced per day at the hourly
// rate in force that day and checked against that day's minimum-wage band.
// Due 7 days after the week ends. Recalculated when the week is re-confirmed.
export const apprenticeWageRecords = pgTable(
  "apprentice_wage_records",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    weekEnding: date("week_ending").notNull(),
    hoursId: integer("hours_id").notNull(),
    paidMins: integer("paid_mins").notNull(),
    // Null when a rate is missing for a paid day, so the wage can't be priced.
    grossPay: numeric("gross_pay"),
    lines: jsonb("lines").$type<unknown[]>().notNull(),
    issues: jsonb("issues").$type<string[]>().notNull().default([]),
    belowMinimum: boolean("below_minimum").notNull().default(false),
    dueDate: date("due_date").notNull(),
    calculatedAt: timestamp("calculated_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    // Locked to the payroll provider's payslip: recalculation from the hours
    // sheet then only refreshes the calculated_* columns (scripts/payroll-lock.sql).
    payrollLockedAt: timestamp("payroll_locked_at", { withTimezone: true }),
    payrollSource: text("payroll_source"),
    payrollPayslipId: integer("payroll_payslip_id"),
    calculatedPaidMins: integer("calculated_paid_mins"),
    calculatedGrossPay: numeric("calculated_gross_pay"),
    calculatedLines: jsonb("calculated_lines").$type<unknown[]>(),
  },
  (t) => [unique("apprentice_wage_records_barber_week").on(t.barberId, t.weekEnding)],
)

// Payments against a wage record. Several part-payments are allowed; the
// balance is the gross wage less the sum of payments.
export const apprenticeWagePayments = pgTable("apprentice_wage_payments", {
  id: serial("id").primaryKey(),
  wageRecordId: integer("wage_record_id").notNull(),
  barberId: integer("barber_id").notNull(),
  amount: numeric("amount").notNull(),
  paidOn: date("paid_on").notNull(),
  method: text("method").notNull(), // bank | cash
  bankReference: text("bank_reference"),
  note: text("note"),
  recordedByUserId: text("recorded_by_user_id").notNull(),
  recordedByName: text("recorded_by_name").notNull(),
  // Stage 06 cash: which safe wallet it came from, who handed it over, and the
  // apprentice confirming (or disputing) receipt. Receipt number is issued on
  // every cash payment.
  safeWalletRef: text("safe_wallet_ref"),
  handedOverByName: text("handed_over_by_name"),
  receiptNumber: text("receipt_number"),
  receivedAt: timestamp("received_at"),
  disputedAt: timestamp("disputed_at"),
  disputeReason: text("dispute_reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Stage 07: weekly declarations. The manager and the apprentice each answer
// the same questions about the week; neither sees the other's answers until
// both have submitted. Due Sunday 23:59 (UK) after the week ends.
export const apprenticeDeclarations = pgTable(
  "apprentice_declarations",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    weekEnding: date("week_ending").notNull(),
    role: text("role").notNull(), // manager | apprentice
    answers: jsonb("answers").$type<Record<string, string>>().notNull(),
    submittedByUserId: text("submitted_by_user_id").notNull(),
    submittedByName: text("submitted_by_name").notNull(),
    late: boolean("late").notNull().default(false),
    submittedAt: timestamp("submitted_at").notNull().defaultNow(),
  },
  (t) => [unique("apprentice_declarations_barber_week_role").on(t.barberId, t.weekEnding, t.role)],
)

// Stages 08/09: compliance issues raised by the automated checks (or by hand
// by HR). `dedupeKey` stops the daily check raising the same issue twice.
// Every issue needs a human review before it's closed.
export const hrComplianceIssues = pgTable("hr_compliance_issues", {
  id: serial("id").primaryKey(),
  dedupeKey: text("dedupe_key").notNull().unique(),
  barberId: integer("barber_id").notNull(),
  weekEnding: date("week_ending"),
  kind: text("kind").notNull(),
  severity: text("severity").notNull().default("medium"), // high | medium | low
  title: text("title").notNull(),
  detail: text("detail"),
  dueDate: date("due_date"),
  status: text("status").notNull().default("open"), // open | resolved | dismissed
  resolutionNote: text("resolution_note"),
  resolvedByName: text("resolved_by_name"),
  resolvedAt: timestamp("resolved_at"),
  escalatedAt: timestamp("escalated_at"),
  // Stage 5 reconciliation: the wage record a money issue is about, and the
  // two-person closure (requested by one HR person, approved by another).
  wageRecordId: integer("wage_record_id"),
  closureRequestedByUserId: text("closure_requested_by_user_id"),
  closureRequestedByName: text("closure_requested_by_name"),
  closureRequestedAt: timestamp("closure_requested_at"),
  closureReason: text("closure_reason"),
  closureOutcome: text("closure_outcome"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// Stage 11: append-only change history for every pay/HR record. Nothing in
// the app updates or deletes rows here (kept six years for HMRC/NMW).
export const hrAuditLog = pgTable("hr_audit_log", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id"),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  action: text("action").notNull(),
  summary: text("summary").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
  actorUserId: text("actor_user_id"),
  actorName: text("actor_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// --- Stage 5: governance enforcement ---------------------------------------
// Append-only log of governance changes (RAID edits, escalations, decisions,
// meetings, duplicate flags). Feeds the Governance > Activity tab.
export const governanceEvents = pgTable("governance_events", {
  id: serial("id").primaryKey(),
  entity: text("entity").notNull(), // action | decision | meeting | site_check
  entityId: integer("entity_id"),
  action: text("action").notNull(),
  summary: text("summary").notNull(),
  functionArea: text("function_area"),
  actorUserId: text("actor_user_id"),
  actorName: text("actor_name").notNull().default("System"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// A governance forum actually held (weekly leadership, fortnightly RAID,
// monthly people/finance, quarterly board, daily exception check). Cadence
// "last held" dates come from here, not from computed recurrence.
export const governanceMeetings = pgTable("governance_meetings", {
  id: serial("id").primaryKey(),
  forum: text("forum").notNull(),
  heldOn: date("held_on").notNull(),
  agenda: text("agenda"),
  attendees: text("attendees"),
  minutes: text("minutes"),
  actionsOut: text("actions_out"),
  completed: boolean("completed").notNull().default(false),
  recordedByUserId: text("recorded_by_user_id"),
  recordedByName: text("recorded_by_name"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})

// Weekly site standards check, separate from takings entry.
export const siteStandardsChecks = pgTable(
  "site_standards_checks",
  {
    id: serial("id").primaryKey(),
    siteId: integer("site_id").notNull(),
    weekEnding: date("week_ending").notNull(),
    items: jsonb("items").$type<Record<string, { ok: boolean; note?: string }>>().notNull(),
    failedCount: integer("failed_count").notNull().default(0),
    submittedByUserId: text("submitted_by_user_id"),
    submittedByName: text("submitted_by_name"),
    submittedAt: timestamp("submitted_at").notNull().defaultNow(),
  },
  (t) => [unique("site_standards_checks_site_week").on(t.siteId, t.weekEnding)],
)

// Statutory Sick Pay rules, effective-dated like the minimum-wage bands. The
// row in force on a sick day decides the weekly rate, AWE cap, waiting days,
// lower earnings limit (null = none) and the maximum entitlement.
export const sspRates = pgTable("ssp_rates", {
  id: serial("id").primaryKey(),
  effectiveFrom: date("effective_from").notNull(),
  weeklyRate: numeric("weekly_rate").notNull(),
  awePercent: integer("awe_percent").notNull().default(80),
  waitingDays: integer("waiting_days").notNull().default(0),
  lowerEarningsLimit: numeric("lower_earnings_limit"),
  maxWeeks: integer("max_weeks").notNull().default(28),
  aweWeeks: integer("awe_weeks").notNull().default(8),
  note: text("note"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// SSP detail for a sickness absence (one per leave_requests sickness row).
// SSP is only paid once a manager or HR has confirmed the absence.
export const sicknessAbsences = pgTable(
  "sickness_absences",
  {
    id: serial("id").primaryKey(),
    leaveRequestId: integer("leave_request_id").notNull(),
    barberId: integer("barber_id").notNull(),
    // self-cert | fit-note | none
    evidence: text("evidence").notNull().default("none"),
    fitNoteFrom: date("fit_note_from"),
    fitNoteTo: date("fit_note_to"),
    confirmedAt: timestamp("confirmed_at"),
    confirmedByUserId: text("confirmed_by_user_id"),
    confirmedByName: text("confirmed_by_name"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("sickness_absences_leave").on(t.leaveRequestId)],
)

// --- Apprentice payslips (Stage 5) ------------------------------------
// One row per payslip in the apprentice's own record. Extracted figures are
// stored as columns; the original PDF is kept alongside (private, served only
// to the apprentice and HR). Append-only: corrections are a new row that
// supersedes the old one, never an edit.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
})

export const apprenticePayslips = pgTable("apprentice_payslips", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  payDate: date("pay_date").notNull(),
  periodStart: date("period_start"),
  periodEnd: date("period_end"),
  hoursPaid: numeric("hours_paid"),
  grossPay: numeric("gross_pay").notNull(),
  sspPaid: numeric("ssp_paid"),
  tax: numeric("tax"),
  employeeNi: numeric("employee_ni"),
  pension: numeric("pension"),
  netPay: numeric("net_pay").notNull(),
  taxCode: text("tax_code"),
  note: text("note"),
  pdfName: text("pdf_name"),
  pdfSize: integer("pdf_size"),
  pdf: bytea("pdf"),
  // upload | historical
  source: text("source").notNull().default("upload"),
  supersedesId: integer("supersedes_id"),
  createdByUserId: text("created_by_user_id"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // Stage 6 (scripts/stage-6-payslip-import.sql). Never select these unless
  // payslipSchemaReady() is true: the live DB may not have them yet.
  taxYear: text("tax_year"),
  taxWeek: integer("tax_week"),
  basicHours: numeric("basic_hours"),
  rate: numeric("rate"),
  sspYtd: numeric("ssp_ytd"),
  pensionYtd: numeric("pension_ytd"),
  totalDeductions: numeric("total_deductions"),
  payMethod: text("pay_method"),
  sourceFilename: text("source_filename"),
  importBatchId: integer("import_batch_id"),
  updatedAt: timestamp("updated_at"),
  updatedByName: text("updated_by_name"),
  deletedAt: timestamp("deleted_at"),
  deletedByName: text("deleted_by_name"),
})

export const payslipImportBatches = pgTable("payslip_import_batches", {
  id: serial("id").primaryKey(),
  fileName: text("file_name").notNull(),
  headerCount: integer("header_count"),
  createdCount: integer("created_count").notNull().default(0),
  duplicateCount: integer("duplicate_count").notNull().default(0),
  errorCount: integer("error_count").notNull().default(0),
  status: text("status").notNull().default("open"),
  report: jsonb("report"),
  createdByUserId: text("created_by_user_id"),
  createdByName: text("created_by_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
})

// --- Accountant payroll-summary import ----------------------------------------
// Created by scripts/payroll-summary-import.sql. Separate from the TaxAssist
// payslip import above. Every period row is historical and summary-derived
// (CHECK constraints): never a payslip, never chased, never NMW/compliance input.

export const payrollSummaryBatches = pgTable("payroll_summary_batches", {
  id: serial("id").primaryKey(),
  sourceFilename: text("source_filename").notNull(),
  sourceLabel: text("source_label").notNull().default("LTZ Barbers Ltd Employee Pay Details"),
  importedByUserId: text("imported_by_user_id"),
  importedByName: text("imported_by_name").notNull(),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  totalRows: integer("total_rows").notNull().default(0),
  createdCount: integer("created_count").notNull().default(0),
  duplicateCount: integer("duplicate_count").notNull().default(0),
  unmatchedCount: integer("unmatched_count").notNull().default(0),
  errorCount: integer("error_count").notNull().default(0),
  totalGrossPay: numeric("total_gross_pay").notNull().default("0"),
  totalIncomeTax: numeric("total_income_tax").notNull().default("0"),
  totalEmployeeNic: numeric("total_employee_nic").notNull().default("0"),
  totalEmployerNic: numeric("total_employer_nic").notNull().default("0"),
  totalNetPay: numeric("total_net_pay").notNull().default("0"),
  report: jsonb("report"),
})

export const payrollSummaryPeriods = pgTable(
  "payroll_summary_periods",
  {
    id: serial("id").primaryKey(),
    personId: integer("person_id").notNull(),
    taxYear: text("tax_year").notNull(),
    periodType: text("period_type").notNull(),
    periodNumber: integer("period_number").notNull(),
    payDate: date("pay_date").notNull(),
    grossPay: numeric("gross_pay").notNull(),
    incomeTax: numeric("income_tax").notNull(),
    employeeNic: numeric("employee_nic").notNull(),
    employerNic: numeric("employer_nic").notNull(),
    netPay: numeric("net_pay").notNull(),
    batchId: integer("batch_id").notNull(),
    source: text("source").notNull().default("accountant_payroll_summary"),
    sourceLabel: text("source_label").notNull().default("LTZ Barbers Ltd Employee Pay Details"),
    isHistorical: boolean("is_historical").notNull().default(true),
    isSummaryDerived: boolean("is_summary_derived").notNull().default(true),
    createdByName: text("created_by_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("payroll_summary_periods_person_period_uniq").on(t.personId, t.taxYear, t.periodType, t.periodNumber)],
)

// --- Stage 7: apprentice paid holiday entitlement ---------------------------
// Created by scripts/stage-7-migration.sql (NOT applied until Martin approves).

// Effective-dated holiday policy (carry-over, overdraw rule, reminders).
export const holidayPolicies = pgTable("holiday_policies", {
  id: serial("id").primaryKey(),
  effectiveFrom: date("effective_from").notNull().unique(),
  carryOverHours: numeric("carry_over_hours").notNull().default("0"),
  protectedCarryExpiryMonths: integer("protected_carry_expiry_months").notNull().default(18),
  overdraw: text("overdraw").notNull().default("warn"),
  largeBalancePct: integer("large_balance_pct").notNull().default(50),
  note: text("note"),
  setByName: text("set_by_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Contracted working pattern per apprentice (days a week), effective-dated.
export const apprenticeWorkingPatterns = pgTable(
  "apprentice_working_patterns",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    contractedDays: numeric("contracted_days").notNull(),
    note: text("note"),
    setByUserId: text("set_by_user_id"),
    setByName: text("set_by_name").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [unique("apprentice_working_patterns_barber_from").on(t.barberId, t.effectiveFrom)],
)

// Closed leave years (archived, never deleted): what was left, carried, lost.
export const holidayYearClosures = pgTable(
  "holiday_year_closures",
  {
    id: serial("id").primaryKey(),
    barberId: integer("barber_id").notNull(),
    leaveYear: integer("leave_year").notNull(),
    entitlementHours: numeric("entitlement_hours"),
    takenHours: numeric("taken_hours").notNull(),
    remainingHours: numeric("remaining_hours").notNull(),
    protectedCarryHours: numeric("protected_carry_hours").notNull().default("0"),
    carriedHours: numeric("carried_hours").notNull(),
    lostHours: numeric("lost_hours").notNull(),
    carryExpiresOn: date("carry_expires_on"),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
    closedByName: text("closed_by_name").notNull(),
    closedAt: timestamp("closed_at").notNull().defaultNow(),
  },
  (t) => [unique("holiday_year_closures_barber_year").on(t.barberId, t.leaveYear)],
)

// --- Stage 8: payslip payment confirmation ----------------------------------
// scripts/stage-8-payslip-confirmation.sql. Separate tables (not new columns)
// so nothing that already reads apprentice_payslips/barbers changes shape.
export const payslipConfirmations = pgTable("payslip_confirmations", {
  id: serial("id").primaryKey(),
  payslipId: integer("payslip_id").notNull(),
  side: text("side").notNull(), // manager | individual
  confirmedByUserId: text("confirmed_by_user_id").notNull(),
  confirmedByName: text("confirmed_by_name").notNull(),
  confirmerBasis: text("confirmer_basis").notNull(), // manager | site-manager | hr-fallback | self
  confirmedAt: timestamp("confirmed_at").notNull().defaultNow(),
  note: text("note"),
  withdrawnAt: timestamp("withdrawn_at"),
  withdrawnByUserId: text("withdrawn_by_user_id"),
  withdrawnByName: text("withdrawn_by_name"),
  withdrawReason: text("withdraw_reason"),
})

export const payslipPersonSettings = pgTable("payslip_person_settings", {
  barberId: integer("barber_id").primaryKey(),
  noManagerRequired: boolean("no_manager_required").notNull().default(false),
  reason: text("reason"),
  setByName: text("set_by_name").notNull(),
  setAt: timestamp("set_at").notNull().defaultNow(),
})

// --- Stage 9 automation (scripts/stage-9-automation.sql). Only touch these
// after stage9SchemaReady() is true: the live DB may not have them yet. ---

export const payslipIntakeItems = pgTable("payslip_intake_items", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  sourceRef: text("source_ref"),
  receivedAt: timestamp("received_at").notNull().defaultNow(),
  fileName: text("file_name").notNull(),
  fileHash: text("file_hash").notNull(),
  fileSize: integer("file_size").notNull(),
  pdf: bytea("pdf"),
  extracted: jsonb("extracted"),
  detectedBarberId: integer("detected_barber_id"),
  detectedName: text("detected_name"),
  taxYear: text("tax_year"),
  taxWeek: integer("tax_week"),
  status: text("status").notNull().default("queued"),
  validationErrors: jsonb("validation_errors").notNull().default([]),
  duplicateReason: text("duplicate_reason"),
  duplicateOfIntakeId: integer("duplicate_of_intake_id"),
  duplicateOfPayslipId: integer("duplicate_of_payslip_id"),
  reviewedByUserId: text("reviewed_by_user_id"),
  reviewedByName: text("reviewed_by_name"),
  reviewedAt: timestamp("reviewed_at"),
  rejectReason: text("reject_reason"),
  importedPayslipId: integer("imported_payslip_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const apprenticeWeekCloses = pgTable("apprentice_week_closes", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  weekEnding: date("week_ending").notNull(),
  status: text("status").notNull().default("closed"),
  checklist: jsonb("checklist").notNull(),
  missing: jsonb("missing").notNull().default([]),
  overrideReason: text("override_reason"),
  overrideByUserId: text("override_by_user_id"),
  overrideByName: text("override_by_name"),
  closedByUserId: text("closed_by_user_id"),
  closedByName: text("closed_by_name").notNull(),
  closedAt: timestamp("closed_at").notNull().defaultNow(),
  reopenedByName: text("reopened_by_name"),
  reopenedAt: timestamp("reopened_at"),
  reopenReason: text("reopen_reason"),
})

export const hrEvidenceExports = pgTable("hr_evidence_exports", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id").notNull(),
  periodFrom: date("period_from").notNull(),
  periodTo: date("period_to").notNull(),
  fileHash: text("file_hash").notNull(),
  counts: jsonb("counts").notNull(),
  exportedByUserId: text("exported_by_user_id").notNull(),
  exportedByName: text("exported_by_name").notNull(),
  exportedAt: timestamp("exported_at").notNull().defaultNow(),
})

export const ruleWatchSources = pgTable("rule_watch_sources", {
  id: serial("id").primaryKey(),
  key: text("key").notNull(),
  ruleKind: text("rule_kind").notNull(),
  url: text("url").notNull(),
  title: text("title").notNull(),
  lastCheckedAt: timestamp("last_checked_at"),
  lastHash: text("last_hash"),
  lastStatus: text("last_status"),
  lastError: text("last_error"),
})

export const ruleChangeProposals = pgTable("rule_change_proposals", {
  id: serial("id").primaryKey(),
  ruleKind: text("rule_kind").notNull(),
  sourceKey: text("source_key").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceTitle: text("source_title"),
  detectedAt: timestamp("detected_at").notNull().defaultNow(),
  effectiveFrom: date("effective_from"),
  oldValues: jsonb("old_values"),
  newValues: jsonb("new_values").notNull(),
  impactSummary: text("impact_summary").notNull(),
  contentHash: text("content_hash").notNull(),
  status: text("status").notNull().default("proposed"),
  decidedByUserId: text("decided_by_user_id"),
  decidedByName: text("decided_by_name"),
  decidedAt: timestamp("decided_at"),
  decisionNote: text("decision_note"),
  appliedRef: text("applied_ref"),
})

export const accessReviews = pgTable("access_reviews", {
  id: serial("id").primaryKey(),
  period: text("period").notNull(),
  dueOn: date("due_on").notNull(),
  status: text("status").notNull().default("open"),
  completedAt: timestamp("completed_at"),
  completedByName: text("completed_by_name"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const accessReviewDecisions = pgTable("access_review_decisions", {
  id: serial("id").primaryKey(),
  reviewId: integer("review_id").notNull(),
  subjectKey: text("subject_key").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  decision: text("decision").notNull(),
  note: text("note"),
  decidedByUserId: text("decided_by_user_id").notNull(),
  decidedByName: text("decided_by_name").notNull(),
  decidedAt: timestamp("decided_at").notNull().defaultNow(),
  approvedByUserId: text("approved_by_user_id"),
  approvedByName: text("approved_by_name"),
  approvedAt: timestamp("approved_at"),
  changeMadeNote: text("change_made_note"),
})

export const cadenceAttestations = pgTable("cadence_attestations", {
  id: serial("id").primaryKey(),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  note: text("note"),
  attestedByUserId: text("attested_by_user_id").notNull(),
  attestedByName: text("attested_by_name").notNull(),
  attestedAt: timestamp("attested_at").notNull().defaultNow(),
})

export const changeRegister = pgTable("change_register", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(),
  requestedByUserId: text("requested_by_user_id").notNull(),
  requestedByName: text("requested_by_name").notNull(),
  prRef: text("pr_ref"),
  deployRef: text("deploy_ref"),
  hasMigration: boolean("has_migration"),
  migrationRef: text("migration_ref"),
  risk: text("risk").notNull(),
  rollbackNote: text("rollback_note"),
  approvedByUserId: text("approved_by_user_id"),
  approvedByName: text("approved_by_name"),
  approvedAt: timestamp("approved_at"),
  approvalNote: text("approval_note"),
  status: text("status").notNull().default("draft"),
  rejectedReason: text("rejected_reason"),
  publishedByName: text("published_by_name"),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

export const automationNudges = pgTable("automation_nudges", {
  id: serial("id").primaryKey(),
  recipient: text("recipient").notNull(),
  nudgeKey: text("nudge_key").notNull(),
  channel: text("channel").notNull(),
  sentAt: timestamp("sent_at").notNull().defaultNow(),
  detail: jsonb("detail"),
})

export const siteStandardsPhotos = pgTable("site_standards_photos", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull(),
  weekEnding: date("week_ending").notNull(),
  itemKey: text("item_key"),
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull(),
  fileSize: integer("file_size").notNull(),
  fileHash: text("file_hash").notNull(),
  data: bytea("data").notNull(),
  uploadedByUserId: text("uploaded_by_user_id").notNull(),
  uploadedByName: text("uploaded_by_name").notNull(),
  uploadedAt: timestamp("uploaded_at").notNull().defaultNow(),
  deletedAt: timestamp("deleted_at"),
})

export const siteStandardsReviews = pgTable("site_standards_reviews", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull(),
  weekEnding: date("week_ending").notNull(),
  status: text("status").notNull(),
  reason: text("reason"),
  reviewedByUserId: text("reviewed_by_user_id").notNull(),
  reviewedByName: text("reviewed_by_name").notNull(),
  reviewedAt: timestamp("reviewed_at").notNull().defaultNow(),
  supersededAt: timestamp("superseded_at"),
})

export const customerSignals = pgTable("customer_signals", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  kind: text("kind").notNull(),
  siteId: integer("site_id"),
  receivedOn: date("received_on").notNull(),
  customerRef: text("customer_ref"),
  summary: text("summary").notNull(),
  externalRef: text("external_ref"),
  status: text("status").notNull().default("open"),
  ownerEmail: text("owner_email").notNull().default("mario@lessthanzerobarbers.com"),
  response: text("response"),
  actionedAt: timestamp("actioned_at"),
  actionedByName: text("actioned_by_name"),
  closedAt: timestamp("closed_at"),
  closedByName: text("closed_by_name"),
  enteredByName: text("entered_by_name").notNull(),
  entryMethod: text("entry_method").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
})

// Staff content uploads (scripts/content-uploads.sql — applied by Martin at go-live).
// Files sit in the private Blob store; served only via /api/content-upload/file/[id].
export const contentUploads = pgTable("content_uploads", {
  id: serial("id").primaryKey(),
  barberId: integer("barber_id"),
  uploaderUserId: text("uploader_user_id").notNull(),
  uploaderName: text("uploader_name").notNull(),
  location: text("location").notNull(), // soresby | woodseats | training
  siteId: integer("site_id").notNull(),
  note: text("note"),
  blobPathname: text("blob_pathname").notNull().unique(),
  fileUrl: text("file_url").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  fileType: text("file_type").notNull(), // photo | video
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  status: text("status").notNull().default("awaiting-grading"),
  sourceKind: text("source_kind"), // takings-line | apprentice-declaration
  sourceId: integer("source_id"),
  service: text("service"),
  serviceDate: date("service_date"),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  uploadedOnLondon: date("uploaded_on_london").notNull(),
})
