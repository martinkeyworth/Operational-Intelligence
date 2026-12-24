/**
 * The single cron register (Martin, 23 Dec 2026): every scheduled job, its
 * intended UK (Europe/London) time, owner and purpose.
 *
 * Vercel Cron only speaks UTC. Each job therefore lists the UTC schedule(s)
 * that hit its UK time in both GMT and BST, and the route runs the job only
 * when `isUkSlot` agrees it is that UK time. One register entry = one job;
 * a job may need one cron expression covering two UTC hours (e.g. "0 7,8").
 *
 * vercel.json must equal `vercelCrons()` — tests/cron-register.test.ts
 * enforces that, so a schedule can never be added outside this register.
 */

export type CronOwner = "HR" | "Cosmin" | "Mario"
export type CronRoute = "/api/cron/weekly" | "/api/cron/team"

export type UkSlot =
  /** Fires at hh:mm UK on the listed London weekdays (0 = Sunday). */
  | { kind: "at"; hour: number; minute: number; days: number[] | "daily" }
  /** Fires every 30 min from Saturday 17:00 UK until Monday 12:00 UK. */
  | { kind: "weekend-cadence" }
  /** Fires every hour; not tied to a UK clock time. */
  | { kind: "hourly"; minute: number }

export type CronEntry = {
  id: string
  route: CronRoute
  /** `step` query value; null = the route's default (no step). */
  step: string | null
  /** Extra fixed query params (e.g. apply=1). */
  query?: string
  /** UTC cron expressions for vercel.json. */
  schedules: string[]
  uk: UkSlot
  ukTime: string
  owner: CronOwner
  purpose: string
}

const DAILY = "daily" as const
const SAT = 6

export const CRON_REGISTER: CronEntry[] = [
  {
    id: "weekly-reminders",
    route: "/api/cron/weekly",
    step: "reminders",
    schedules: ["0 16,17 * * 6"],
    uk: { kind: "at", hour: 17, minute: 0, days: [SAT] },
    ukTime: "Saturday 17:00",
    owner: "Cosmin",
    purpose: "Saturday 'update your section' reminder for the weekly board report.",
  },
  {
    id: "weekly-cadence",
    route: "/api/cron/weekly",
    step: "cadence",
    schedules: ["*/30 16-23 * * 6", "*/30 * * * 0", "*/30 0-12 * * 1"],
    uk: { kind: "weekend-cadence" },
    ukTime: "Every 30 min, Saturday 17:00 – Monday 12:00",
    owner: "Cosmin",
    purpose: "Board report chain: collection → analysis → COO narrative → CEO response → report.",
  },
  {
    id: "stalled-reports",
    route: "/api/cron/weekly",
    step: "stalled-reports",
    schedules: ["0 7,8 * * *"],
    uk: { kind: "at", hour: 8, minute: 0, days: DAILY },
    ukTime: "Daily 08:00",
    owner: "Cosmin",
    purpose: "Re-chases a board report still blocked after the weekend window.",
  },
  {
    id: "brand-rtb",
    route: "/api/cron/weekly",
    step: "brand-rtb",
    schedules: ["45 19,20 * * 6"],
    uk: { kind: "at", hour: 20, minute: 45, days: [SAT] },
    ukTime: "Saturday 20:45",
    owner: "Mario",
    purpose: "Weekly brand RTB summary.",
  },
  {
    id: "action-reminders",
    route: "/api/cron/weekly",
    step: "red-action-reminders",
    schedules: ["0 6,7 * * *"],
    uk: { kind: "at", hour: 7, minute: 0, days: DAILY },
    ukTime: "Daily 07:00",
    owner: "Cosmin",
    purpose: "Reminders for overdue governance actions.",
  },
  {
    id: "escalate",
    route: "/api/cron/weekly",
    step: "escalate",
    schedules: ["5 6,7 * * *"],
    uk: { kind: "at", hour: 7, minute: 5, days: DAILY },
    ukTime: "Daily 07:05",
    owner: "Cosmin",
    purpose: "Escalates overdue actions to the COO.",
  },
  {
    id: "raid-enforce",
    route: "/api/cron/weekly",
    step: "raid-enforce",
    schedules: ["15 6,7 * * *"],
    uk: { kind: "at", hour: 7, minute: 15, days: DAILY },
    ukTime: "Daily 07:15",
    owner: "Cosmin",
    purpose: "RAID register rules (owners, due dates, reviews).",
  },
  {
    id: "daily-exceptions",
    route: "/api/cron/weekly",
    step: "daily-exceptions",
    schedules: ["0 8,9 * * *"],
    uk: { kind: "at", hour: 9, minute: 0, days: DAILY },
    ukTime: "Daily 09:00",
    owner: "Cosmin",
    purpose: "Daily exceptions digest to owners with open items.",
  },
  {
    id: "team-daily",
    route: "/api/cron/team",
    step: null,
    schedules: ["0 5,6 * * *"],
    uk: { kind: "at", hour: 6, minute: 0, days: DAILY },
    ukTime: "Daily 06:00",
    owner: "HR",
    purpose: "Schedules 1-2-1s, opens 360 cycles, reviewer reminders.",
  },
  {
    id: "holiday-lookahead",
    route: "/api/cron/team",
    step: "holiday-lookahead",
    schedules: ["0 17,18 * * 6"],
    uk: { kind: "at", hour: 18, minute: 0, days: [SAT] },
    ukTime: "Last Saturday of the month 18:00",
    owner: "HR",
    purpose: "Who's off next month digest to managers and leadership.",
  },
  {
    id: "hr-daily",
    route: "/api/cron/team",
    step: "hr-daily",
    schedules: ["0 8,9 * * *"],
    uk: { kind: "at", hour: 9, minute: 0, days: DAILY },
    ukTime: "Daily 09:00",
    owner: "HR",
    purpose: "Apprentice/HR compliance checks and HR reminders.",
  },
  {
    id: "pay-confirm-chase",
    route: "/api/cron/team",
    step: "pay-confirm-chase",
    schedules: ["0 8,9 * * *"],
    uk: { kind: "at", hour: 9, minute: 0, days: DAILY },
    ukTime: "Daily 09:00",
    owner: "HR",
    purpose: "24-hour chase to each person with outstanding own weekly pay confirmations, until all are confirmed or disputed (individual only, never Martin).",
  },
  {
    id: "vle-review-chase",
    route: "/api/cron/team",
    step: "vle-review-chase",
    schedules: ["0 7,8 * * *"],
    uk: { kind: "at", hour: 8, minute: 0, days: DAILY },
    ukTime: "Daily 08:00",
    owner: "HR",
    purpose: "Monthly VLE review flag chase: apprentice whose month isn't confirmed by the 7th of the next (weekly re-chase) + summary to Ravi. Never Martin; awaiting signup / agreed break not chased.",
  },
  {
    id: "cpd-chase",
    route: "/api/cron/team",
    step: "cpd-chase",
    schedules: ["0 7,8 * * *"],
    uk: { kind: "at", hour: 8, minute: 0, days: DAILY },
    ukTime: "Daily 08:00",
    owner: "HR",
    purpose: "CPD / training-plan chases and summaries.",
  },
  {
    id: "decisions-notify",
    route: "/api/cron/team",
    step: "decisions-notify",
    schedules: ["0 7,8 * * *"],
    uk: { kind: "at", hour: 8, minute: 0, days: DAILY },
    ukTime: "Daily 08:00",
    owner: "Cosmin",
    purpose: "Decision requests and escalations to decision owners.",
  },
  {
    id: "automation-daily",
    route: "/api/cron/team",
    step: "automation-daily",
    schedules: ["30 7,8 * * *"],
    uk: { kind: "at", hour: 8, minute: 30, days: DAILY },
    ukTime: "Daily 08:30",
    owner: "Cosmin",
    purpose: "GOV.UK rules watch (proposals only) + owner exception digests.",
  },
  {
    id: "feeds-poll",
    route: "/api/cron/team",
    step: "feeds-poll",
    schedules: ["15 * * * *"],
    uk: { kind: "hourly", minute: 15 },
    ukTime: "Hourly at :15",
    owner: "Mario",
    purpose: "Polls connected data feeds (sends no email).",
  },
  {
    id: "leaders-meeting",
    route: "/api/cron/team",
    step: "leaders-meeting",
    schedules: ["25 * * * *"],
    uk: { kind: "hourly", minute: 25 },
    ukTime: "Hourly at :25",
    owner: "Cosmin",
    purpose: "Weekly leaders meeting: creates the next instance, refreshes its agenda until start, freezes it at start (sends no email).",
  },
  {
    id: "my-actions-ageing",
    route: "/api/cron/team",
    step: "my-actions-ageing",
    query: "apply=1",
    schedules: ["0 6,7 * * *"],
    uk: { kind: "at", hour: 7, minute: 0, days: DAILY },
    ukTime: "Daily 07:00",
    owner: "Cosmin",
    purpose: "My actions outstanding 5+ days → RAID; 10+ days → COO.",
  },
  {
    id: "taxassist-generate",
    route: "/api/cron/team",
    step: "taxassist-generate",
    // Sat 00:00 UK = Fri 23:00 UTC (BST) or Sat 00:00 UTC (GMT).
    schedules: ["0 0,23 * * 5,6"],
    uk: { kind: "at", hour: 0, minute: 0, days: [SAT] },
    ukTime: "Saturday 00:00",
    owner: "HR",
    purpose: "Drafts the TaxAssist payroll run for the following week (never sends).",
  },
  {
    id: "retention",
    route: "/api/cron/team",
    step: "retention",
    schedules: ["30 2,3 * * *"],
    uk: { kind: "at", hour: 3, minute: 30, days: DAILY },
    ukTime: "Daily 03:30",
    owner: "HR",
    purpose: "Retention job. Dry run: records what WOULD be purged; NMW evidence never purged.",
  },
  {
    id: "contract-sweep",
    route: "/api/cron/team",
    step: "contract-sweep",
    // Monday 07:00 UK = 06:00 UTC (BST) or 07:00 UTC (GMT).
    schedules: ["0 6,7 * * 1"],
    uk: { kind: "at", hour: 7, minute: 0, days: [1] },
    ukTime: "Monday 07:00",
    owner: "HR",
    purpose: "Contract register sweep: raises/re-raises missing-contract HR actions and flags POTENTIAL breaches for HR review. Sends no email.",
  },
]

/** London wall-clock parts for an instant. */
export function londonParts(now: Date): { day: number; hour: number; minute: number; date: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ""
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  return {
    day: days.indexOf(get("weekday")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    date: `${get("year")}-${get("month")}-${get("day")}`,
  }
}

/**
 * True when `now` is the entry's intended UK time. Vercel invokes a little
 * after the scheduled minute, so we match the UK hour (and day) only — the
 * other UTC candidate is always a different UK hour.
 */
export function isUkSlot(entry: CronEntry, now: Date): boolean {
  const p = londonParts(now)
  switch (entry.uk.kind) {
    case "hourly":
      return true
    case "weekend-cadence":
      if (p.day === 6) return p.hour >= 17
      if (p.day === 0) return true
      if (p.day === 1) return p.hour < 12
      return false
    case "at": {
      const dayOk = entry.uk.days === "daily" || entry.uk.days.includes(p.day)
      return dayOk && p.hour === entry.uk.hour
    }
  }
}

export function findCronEntry(route: CronRoute, step: string | null): CronEntry | undefined {
  return CRON_REGISTER.find((e) => e.route === route && e.step === (step || null))
}

export function cronPath(e: CronEntry): string {
  const qs = [e.step ? `step=${e.step}` : null, e.query ?? null].filter(Boolean).join("&")
  return qs ? `${e.route}?${qs}` : e.route
}

/** Exactly what vercel.json "crons" must contain. */
export function vercelCrons(): { path: string; schedule: string }[] {
  return CRON_REGISTER.flatMap((e) => e.schedules.map((schedule) => ({ path: cronPath(e), schedule })))
}

/**
 * Route-level gate. Returns a skip reason, or null to run. `force=1` (manual,
 * CRON_SECRET-authenticated) bypasses the clock; unregistered steps run as before.
 */
export function ukGateSkipReason(route: CronRoute, step: string | null, now: Date, force: boolean): string | null {
  if (force) return null
  const entry = findCronEntry(route, step)
  if (!entry || isUkSlot(entry, now)) return null
  const p = londonParts(now)
  return `Not ${entry.ukTime} UK (London is ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")})`
}
