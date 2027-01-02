import { addDaysIso, londonToday, previousWeekEnding, weekDates, weekEndingFor } from "@/lib/dates-shared"
import { isPastSiteDeadline } from "@/lib/site-closures-shared"
import type { BooksyReviewSnapshot } from "@/lib/rota/booksy-reviews-snapshot-shared"

/**
 * 1-2-1 measures as week-on-week series with a running total. Every value is
 * computed from records the app already holds (or a dated Booksy snapshot);
 * nothing is estimated and no prior week is ever invented.
 */

export const WINDOW_WEEKS = 12
/** Extra history kept so a previous 1-2-1 can be compared. */
export const HISTORY_WEEKS = 26
export const WOW_STARTS_NEXT_WEEK = "Week-on-week starts next week"
export const NO_DATA = "No data yet"

export type MeasureKey = "cpd" | "utilisation" | "reviews" | "rtb" | "confirmations" | "takings-entry" | "declarations" | "cadence"
export type MeasureUnit = "pct" | "count"
export type MeasureState = "ok" | "no-data" | "not-applicable"

export type WeekPoint = { week: string; label: string; value: number | null; detail: string }

export type Measure = {
  key: MeasureKey
  label: string
  state: MeasureState
  /** Shown instead of figures when state is not "ok". */
  reason: string | null
  unit: MeasureUnit
  lowerIsBetter: boolean
  period: string
  thisWeek: WeekPoint | null
  lastWeek: WeekPoint | null
  change: number | null
  wowNote: string | null
  runningLabel: string
  running: string
  sinceLastOneToOne: { date: string; then: string; now: string; change: number | null } | null
  extra: string[]
  note: string | null
}

export const fmtValue = (unit: MeasureUnit, v: number | null): string =>
  v === null ? "—" : unit === "pct" ? `${Math.round(v)}%` : String(v)

export const fmtChange = (unit: MeasureUnit, v: number | null): string => {
  if (v === null) return "—"
  const r = unit === "pct" ? Math.round(v) : v
  if (r === 0) return unit === "pct" ? "0 pts" : "0"
  return `${r > 0 ? "+" : ""}${r}${unit === "pct" ? " pts" : ""}`
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
export const shortDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
export const weekLabel = (weekEnding: string) => `w/e ${shortDate(weekEnding)}`
const pct = (n: number, d: number) => (d === 0 ? null : (n / d) * 100)
const gbp = (n: number) => `£${n.toFixed(2)}`

/** Completed weeks (Sun–Sat, keyed by Saturday), oldest first, ending with last week. */
export function completedWeeks(today: string, n = HISTORY_WEEKS): string[] {
  const last = previousWeekEnding(weekEndingFor(today))
  return Array.from({ length: n }, (_, i) => addDaysIso(last, -7 * (n - 1 - i)))
}

const windowOf = (weeks: string[]) => weeks.slice(-WINDOW_WEEKS)
const periodFor = (weeks: string[]) =>
  weeks.length === 0 ? NO_DATA : `${weeks.length} week${weeks.length === 1 ? "" : "s"}, ${weekLabel(weeks[0])} – ${weekLabel(weeks.at(-1)!)}`

type Base = Pick<Measure, "key" | "label" | "unit" | "lowerIsBetter">

function blank(base: Base, state: Exclude<MeasureState, "ok">, reason: string, extra: string[] = [], note: string | null = null): Measure {
  return {
    ...base,
    state,
    reason,
    period: state === "no-data" ? NO_DATA : "Not applicable",
    thisWeek: null,
    lastWeek: null,
    change: null,
    wowNote: null,
    runningLabel: "",
    running: "",
    sinceLastOneToOne: null,
    extra,
    note,
  }
}

/** Shared week-on-week shape from a series whose last point is "this week". */
function fromSeries(
  base: Base,
  points: WeekPoint[],
  opts: { period: string; runningLabel: string; running: string; previous121?: string | null; extra?: string[]; note?: string | null },
): Measure {
  const thisWeek = points.at(-1) ?? null
  const lastWeek = points.length >= 2 ? points.at(-2)! : null
  const change = thisWeek?.value != null && lastWeek?.value != null ? thisWeek.value - lastWeek.value : null
  let since: Measure["sinceLastOneToOne"] = null
  if (opts.previous121 && thisWeek) {
    const wk = weekEndingFor(opts.previous121)
    const then = points.find((p) => p.week === wk && p.week !== thisWeek.week)
    if (then)
      since = {
        date: opts.previous121,
        then: fmtValue(base.unit, then.value),
        now: fmtValue(base.unit, thisWeek.value),
        change: then.value != null && thisWeek.value != null ? thisWeek.value - then.value : null,
      }
  }
  return {
    ...base,
    state: "ok",
    reason: null,
    period: opts.period,
    thisWeek,
    lastWeek,
    change,
    wowNote: lastWeek ? null : WOW_STARTS_NEXT_WEEK,
    runningLabel: opts.runningLabel,
    running: opts.running,
    sinceLastOneToOne: since,
    extra: opts.extra ?? [],
    note: opts.note ?? null,
  }
}

// ---------------------------------------------------------------- 1. CPD

export type CpdMeasureInput = {
  planInPlace: boolean
  items: { status: string; completedOn: string | null; targetDate: string | null }[]
}

export function cpdMeasure(input: CpdMeasureInput, weeks: string[], today: string, previous121: string | null): Measure {
  const base: Base = { key: "cpd", label: "CPD actions delivered", unit: "count", lowerIsBetter: false }
  if (input.items.length === 0)
    return blank(base, "no-data", `${NO_DATA} — no CPD actions on the plan${input.planInPlace ? "" : " (plan missing)"}`)
  const win = windowOf(weeks)
  const points = weeks.map((w) => {
    const n = input.items.filter((i) => i.status === "complete" && i.completedOn && weekEndingFor(i.completedOn) === w).length
    return { week: w, label: weekLabel(w), value: n, detail: `${n} delivered` }
  })
  const delivered = input.items.filter((i) => i.status === "complete").length
  const open = input.items.filter((i) => i.status !== "complete")
  const overdue = open.filter((i) => i.targetDate && i.targetDate < today).length
  return fromSeries(base, points.filter((p) => win.includes(p.week) || p.week === weekEndingFor(previous121 ?? "1970-01-01")), {
    period: periodFor(win),
    runningLabel: "Running total",
    running: `${delivered} delivered · ${open.length} outstanding${overdue ? ` (${overdue} overdue)` : ""}`,
    previous121,
  })
}

// ---------------------------------------------------------------- 2. Utilisation (Booksy)

export type UtilisationSnapshotPoint = { weekCommencing: string; label: string; availableMinutes: number; occupiedMinutes: number }

export function utilisationMeasure(points: UtilisationSnapshotPoint[], noneLabel: string, note: string): Measure {
  const base: Base = { key: "utilisation", label: "Utilisation (booked + Time Reservations)", unit: "pct", lowerIsBetter: false }
  if (points.length === 0) return blank(base, "not-applicable", noneLabel, [], note)
  const series = points.map((p) => ({
    week: p.weekCommencing,
    label: `w/c ${shortDate(p.weekCommencing)}`,
    value: pct(p.occupiedMinutes, p.availableMinutes),
    detail: p.label,
  }))
  const vals = series.map((s) => s.value).filter((v): v is number => v !== null)
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  return fromSeries(base, series, {
    period: `${series.length} weekly Booksy snapshot${series.length === 1 ? "" : "s"} from w/c ${shortDate(series[0].week)}`,
    runningLabel: `Rolling average (${vals.length} wk)`,
    running: fmtValue("pct", avg),
    note,
  })
}

// ---------------------------------------------------------------- 3. Booksy reviews

export function reviewsMeasure(ref: string | null, snapshots: readonly BooksyReviewSnapshot[], noneLabel: string): Measure {
  const base: Base = { key: "reviews", label: "Booksy reviews (new this week)", unit: "count", lowerIsBetter: false }
  if (!ref) return blank(base, "not-applicable", noneLabel)
  const mine = snapshots
    .map((s) => ({ s, rows: s.rows.filter((r) => r.ref === ref) }))
    .filter((x) => x.rows.length > 0)
  if (mine.length === 0) return blank(base, "no-data", `${NO_DATA} — no Booksy review figures recorded for this person`)
  const total = (rows: typeof mine[number]["rows"]) => rows.reduce((a, r) => a + (r.totalReviews ?? 0), 0)
  const series: WeekPoint[] = mine.map((x, i) => {
    const prev = i > 0 ? total(mine[i - 1].rows) : null
    return {
      week: x.s.weekCommencing,
      label: `w/c ${shortDate(x.s.weekCommencing)}`,
      value: prev === null ? null : total(x.rows) - prev,
      detail: prev === null ? "First snapshot — needs a second weekly snapshot to count new reviews" : `${total(x.rows) - prev} new since last snapshot`,
    }
  })
  const latest = mine.at(-1)!
  const extra = latest.rows.map((r) => {
    const split = r.starSplit
      ? r.starSplit.threeOrLower === 0 && r.periodReviewCount === r.starSplit.fourToFive && r.periodRating === 5
        ? " · all 5-star"
        : ` · ${r.starSplit.fourToFive} at 4–5 star, ${r.starSplit.threeOrLower} lower`
      : ""
    return `${r.periodLabel}: ${r.periodReviewCount ?? "—"} reviews, avg ${r.periodRating?.toFixed(2) ?? "—"}${split}`
  })
  const avg = latest.rows[0]?.rating
  return fromSeries(base, series, {
    period: `${mine.length} weekly snapshot${mine.length === 1 ? "" : "s"}, extracted ${shortDate(latest.s.extractedOn)} ${latest.s.extractedOn.slice(0, 4)} from ${latest.s.source}`,
    runningLabel: "All-time total",
    running: `${total(latest.rows)} reviews${avg != null && latest.rows.length === 1 ? ` · avg ${avg.toFixed(2)}` : ""}`,
    extra,
    note: latest.s.coverageNote,
  })
}

// ---------------------------------------------------------------- 4. RTB

export type EmploymentBasis = "apprentice" | "employed" | "self-employed" | "unevidenced"

export function rtbMeasure(
  basis: EmploymentBasis,
  rows: { weekEnding: string; due: number; paid: boolean }[],
  weeks: string[],
  previous121: string | null,
): Measure {
  const base: Base = { key: "rtb", label: "RTB paid (transfer marked complete)", unit: "pct", lowerIsBetter: false }
  if (basis === "apprentice") return blank(base, "not-applicable", "Not applicable — apprentice (paid a wage, no RTB)")
  if (basis === "employed") return blank(base, "not-applicable", "Not applicable — employed (no RTB)")
  const due = rows.filter((r) => r.due > 0 && weeks.includes(r.weekEnding))
  if (due.length === 0) return blank(base, "no-data", `${NO_DATA} — no RTB due in the last ${WINDOW_WEEKS} weeks`)
  const firstWeek = due.map((r) => r.weekEnding).sort()[0]
  const live = weeks.filter((w) => w >= firstWeek)
  const points = live.map((w) => {
    const r = due.find((x) => x.weekEnding === w)
    return {
      week: w,
      label: weekLabel(w),
      value: r ? (r.paid ? 100 : 0) : null,
      detail: r ? `${gbp(r.due)} due · ${r.paid ? "paid" : "not marked paid"}` : "No RTB due",
    }
  })
  const win = windowOf(live)
  const inWin = due.filter((r) => win.includes(r.weekEnding))
  const paid = inWin.filter((r) => r.paid).length
  return fromSeries(base, points, {
    period: periodFor(win),
    runningLabel: "Cumulative paid",
    running: `${paid} of ${inWin.length} weeks (${fmtValue("pct", pct(paid, inWin.length))}) · ${gbp(inWin.reduce((a, r) => a + r.due, 0))} due`,
    previous121,
    extra: basis === "unevidenced" ? ["Employment type not evidenced — treated as self-employed for RTB."] : [],
    note: "The app records whether the RTB transfer was completed, not when. Payment timing: no data yet.",
  })
}

// ---------------------------------------------------------------- 5. Confirmations

export type SiteConfirmInput = {
  sites: { siteId: number; name: string }[]
  /** Weeks each managed site had takings entered (confirmation required). */
  takingWeeks: { siteId: number; weekEnding: string }[]
  confirmations: { siteId: number; weekEnding: string; confirmedAt: Date | null }[]
}

export function siteConfirmMeasure(input: SiteConfirmInput, weeks: string[], previous121: string | null): Measure {
  const base: Base = { key: "confirmations", label: "Weekly site confirmations within 2h of closing", unit: "pct", lowerIsBetter: false }
  const required = input.takingWeeks.filter((t) => weeks.includes(t.weekEnding))
  if (required.length === 0) return blank(base, "no-data", `${NO_DATA} — no confirmations required in the last ${WINDOW_WEEKS} weeks`)
  const status = (siteId: number, week: string) => {
    const c = input.confirmations.find((x) => x.siteId === siteId && x.weekEnding === week && x.confirmedAt)
    return !c ? "missing" : isPastSiteDeadline(siteId, week, c.confirmedAt!) ? "late" : "on-time"
  }
  const firstWeek = required.map((r) => r.weekEnding).sort()[0]
  const live = weeks.filter((w) => w >= firstWeek)
  const points = live.map((w) => {
    const req = required.filter((r) => r.weekEnding === w)
    const s = req.map((r) => status(r.siteId, w))
    const on = s.filter((x) => x === "on-time").length
    const late = s.filter((x) => x === "late").length
    const missing = s.filter((x) => x === "missing").length
    return {
      week: w,
      label: weekLabel(w),
      value: req.length ? pct(on, req.length) : null,
      detail: req.length ? `${on} of ${req.length} on time${late ? `, ${late} late` : ""}${missing ? `, ${missing} missing` : ""}` : "None required",
    }
  })
  const win = windowOf(live)
  const all = required.filter((r) => win.includes(r.weekEnding)).map((r) => status(r.siteId, r.weekEnding))
  const on = all.filter((x) => x === "on-time").length
  return fromSeries(base, points, {
    period: periodFor(win),
    runningLabel: "Cumulative on time",
    running: `${on} of ${all.length} (${fmtValue("pct", pct(on, all.length))})`,
    previous121,
    extra: [`Sites managed: ${input.sites.map((s) => s.name).join(", ")}`],
  })
}

export type PayConfirmRow = { weekEnding: string; side: "individual" | "manager"; confirmedAt: Date; withdrawn: boolean }

const daysAfterWeek = (week: string, at: Date) => Math.max(0, Math.round((at.getTime() - Date.parse(`${addDaysIso(week, 1)}T00:00:00Z`)) / 86400000))

export function payConfirmMeasure(dueWeeks: string[], rows: PayConfirmRow[], weeks: string[], previous121: string | null): Measure {
  const base: Base = { key: "confirmations", label: "Weekly pay confirmed (both sides)", unit: "pct", lowerIsBetter: false }
  const due = dueWeeks.filter((w) => weeks.includes(w)).sort()
  if (due.length === 0) return blank(base, "no-data", `${NO_DATA} — no pay weeks due in the last ${WINDOW_WEEKS} weeks`)
  const live = rows.filter((r) => !r.withdrawn)
  const side = (w: string, s: PayConfirmRow["side"]) => live.find((r) => r.weekEnding === w && r.side === s) ?? null
  if (live.length === 0)
    return blank(base, "no-data", `${NO_DATA} — no pay-week confirmations recorded yet (${due.length} week${due.length === 1 ? "" : "s"} due, both sides outstanding)`)
  const points = weeks
    .filter((w) => w >= due[0])
    .map((w) => {
      if (!due.includes(w)) return { week: w, label: weekLabel(w), value: null, detail: "No pay due" }
      const i = side(w, "individual")
      const m = side(w, "manager")
      const fmt = (r: PayConfirmRow | null) => (r ? `${daysAfterWeek(w, r.confirmedAt)}d` : "outstanding")
      return { week: w, label: weekLabel(w), value: ((i ? 1 : 0) + (m ? 1 : 0)) * 50, detail: `Individual ${fmt(i)} · manager ${fmt(m)}` }
    })
  const win = due.slice(-WINDOW_WEEKS)
  const both = win.filter((w) => side(w, "individual") && side(w, "manager")).length
  const speeds = (s: PayConfirmRow["side"]) => {
    const d = win.map((w) => side(w, s)).filter((r): r is PayConfirmRow => !!r).map((r) => daysAfterWeek(r.weekEnding, r.confirmedAt))
    return d.length ? `${(d.reduce((a, b) => a + b, 0) / d.length).toFixed(1)}d` : "none yet"
  }
  return fromSeries(base, points, {
    period: periodFor(win),
    runningLabel: "Cumulative both sides",
    running: `${both} of ${win.length} weeks · avg speed individual ${speeds("individual")}, manager ${speeds("manager")}`,
    previous121,
    note: "Speed = days after the pay week ended.",
  })
}

// ---------------------------------------------------------------- 6. Daily takings entry

export type TakingsEntryInput = {
  expectedDays: number
  days: { date: string; createdAt: Date }[]
  leaveDates: string[]
}

export function takingsEntryMeasure(input: TakingsEntryInput, weeks: string[], previous121: string | null, isApprentice: boolean): Measure {
  const base: Base = { key: "takings-entry", label: "Daily takings entered same day", unit: "pct", lowerIsBetter: false }
  const inRange = input.days.filter((d) => weeks.includes(weekEndingFor(d.date)))
  if (inRange.length === 0)
    return blank(
      base,
      isApprentice ? "not-applicable" : "no-data",
      isApprentice ? "Not applicable — apprentice (no daily takings entered)" : `${NO_DATA} — no daily takings entered in the last ${WINDOW_WEEKS} weeks`,
    )
  const firstWeek = weekEndingFor(inRange.map((d) => d.date).sort()[0])
  const live = weeks.filter((w) => w >= firstWeek)
  const leave = new Set(input.leaveDates)
  const stats = (w: string) => {
    const entered = inRange.filter((d) => weekEndingFor(d.date) === w)
    const same = entered.filter((d) => londonToday(d.createdAt) === d.date).length
    const onLeave = weekDates(w).filter((d) => leave.has(d)).length
    const expected = Math.max(0, input.expectedDays - onLeave)
    return { entered: entered.length, same, late: entered.length - same, missing: Math.max(0, expected - entered.length) }
  }
  const points = live.map((w) => {
    const s = stats(w)
    return {
      week: w,
      label: weekLabel(w),
      value: pct(s.same, s.entered),
      detail: `${s.same} same day, ${s.late} late, ${s.missing} missing`,
    }
  })
  const win = windowOf(live)
  const t = win.map(stats).reduce((a, s) => ({ entered: a.entered + s.entered, same: a.same + s.same, late: a.late + s.late, missing: a.missing + s.missing }), {
    entered: 0,
    same: 0,
    late: 0,
    missing: 0,
  })
  return fromSeries(base, points, {
    period: periodFor(win),
    runningLabel: "Cumulative",
    running: `${fmtValue("pct", pct(t.same, t.entered))} same day · ${t.late} late · ${t.missing} missing days`,
    previous121,
    note: `Missing = expected ${input.expectedDays} working days a week, less approved leave, minus days entered.`,
  })
}

// ---------------------------------------------------------------- 7. Declarations & flags

export type FlagInput = { raisedOn: string; open: boolean; resolvedOn: string | null; kind: "compliance" | "pay-dispute" | "cash-dispute" | "pay-query" }

export function declarationsMeasure(flags: FlagInput[], weeks: string[], previous121: string | null): Measure {
  const base: Base = { key: "declarations", label: "Flags & disputes raised", unit: "count", lowerIsBetter: true }
  const win = windowOf(weeks)
  const points = weeks.map((w) => {
    const raised = flags.filter((f) => weekEndingFor(f.raisedOn) === w).length
    const resolved = flags.filter((f) => f.resolvedOn && weekEndingFor(f.resolvedOn) === w).length
    return { week: w, label: weekLabel(w), value: raised, detail: `${raised} raised, ${resolved} resolved` }
  })
  const open = flags.filter((f) => f.open)
  const raisedWin = flags.filter((f) => win.includes(weekEndingFor(f.raisedOn))).length
  const disputes = flags.filter((f) => f.kind !== "compliance")
  return fromSeries(base, points.filter((p) => win.includes(p.week) || p.week === weekEndingFor(previous121 ?? "1970-01-01")), {
    period: periodFor(win),
    runningLabel: "Status",
    running: `${open.length === 0 ? "Clean" : `${open.length} open`} · ${raisedWin} raised in ${win.length} weeks`,
    previous121,
    extra: [`Disputes: ${disputes.length} (${disputes.filter((d) => d.open).length} open) · compliance flags: ${flags.length - disputes.length}`],
  })
}

// ---------------------------------------------------------------- 8. Cadence reliability

export type CadenceItem = { kind: "action" | "decision"; title: string; due: string; doneAt: Date | null }

export function cadenceMeasure(items: CadenceItem[], weeks: string[], today: string, previous121: string | null): Measure {
  const base: Base = { key: "cadence", label: "Actions & decisions done by due date", unit: "pct", lowerIsBetter: false }
  const dueItems = items.filter((i) => i.due <= today || i.doneAt)
  const upcoming = items.filter((i) => i.due > today && !i.doneAt)
  const upcomingNote = upcoming.length ? [`${upcoming.length} not yet due (next ${shortDate(upcoming.map((i) => i.due).sort()[0])})`] : []
  const onTime = (i: CadenceItem) => !!i.doneAt && londonToday(i.doneAt) <= i.due
  const scored = dueItems.filter((i) => weeks.includes(weekEndingFor(i.due)) || weekEndingFor(i.due) > weeks.at(-1)!)
  if (scored.length === 0) return blank(base, "no-data", `${NO_DATA} — no actions or decisions have fallen due`, upcomingNote)
  const weekOf = (i: CadenceItem) => {
    const w = weekEndingFor(i.due)
    return w > weeks.at(-1)! ? weeks.at(-1)! : w
  }
  const firstWeek = scored.map(weekOf).sort()[0]
  const live = weeks.filter((w) => w >= firstWeek)
  const points = live.map((w) => {
    const these = scored.filter((i) => weekOf(i) === w)
    const on = these.filter(onTime).length
    return { week: w, label: weekLabel(w), value: these.length ? pct(on, these.length) : null, detail: these.length ? `${on} of ${these.length} on time` : "Nothing due" }
  })
  const on = scored.filter(onTime).length
  return fromSeries(base, points, {
    period: periodFor(windowOf(live)),
    runningLabel: "Cumulative on time",
    running: `${on} of ${scored.length} (${fmtValue("pct", pct(on, scored.length))})`,
    previous121,
    extra: upcomingNote,
  })
}
