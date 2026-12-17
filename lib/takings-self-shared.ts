// Barber self-report of takings — pure, client-safe policy.
//
// A barber always owns their OWN takings entry: daily lines on /today and the
// weekly view on /my-takings. Nobody else is ever routed a barber's self-entry
// action; managers get the separate "confirm takings" action, and oversight
// (HR / CEO / ops) sees everything without being assigned anything.

import type { RoutedItem } from "@/lib/routing/routing-shared"

export type BarberTakingsInput = {
  barberId: number
  barberName: string
  /** Linked login. A barber with no login cannot self-report (site count item covers them). */
  barberUserId: string | null
  /** Site the barber is on for the period being reported. */
  siteId: number
  /** The CEO is never an expected submitter (matches the submissions board). */
  isCeo: boolean
  suspended: boolean
  /** Reporting week (latest board week) and whether this barber has a figure for it. */
  reportWeekEnding: string | null
  reportWeekHasEntry: boolean
  reportWeekConfirmed: boolean
  onHolidayReportWeek: boolean
  /** Today (UK) and whether any line is logged for it. */
  today: string
  todayHasEntry: boolean
  currentWeekConfirmed: boolean
  onHolidayToday: boolean
}

export const MY_TAKINGS_HREF = "/my-takings"
export const TODAY_TAKINGS_HREF = "/today"

/**
 * The barber's own takings actions. Owner = the barber only, rule "takings-self".
 * Weekly: reporting week has no figure yet. Daily: nothing logged today.
 * Nothing once the site week is confirmed (locked), on holiday, or for the CEO.
 */
export function routeBarberTakings(i: BarberTakingsInput): RoutedItem[] {
  if (!i.barberUserId || i.isCeo || i.suspended) return []
  const out: RoutedItem[] = []
  const owner = {
    ownerUserIds: [i.barberUserId],
    ownerLabel: i.barberName,
    rule: "takings-self" as const,
    unrouted: false,
    escalated: false,
    roleLabel: "As barber",
    category: "Takings" as const,
    siteId: i.siteId,
  }
  if (i.reportWeekEnding && !i.reportWeekHasEntry && !i.reportWeekConfirmed && !i.onHolidayReportWeek) {
    out.push({
      ...owner,
      key: `takings-self-week:${i.barberId}:${i.reportWeekEnding}`,
      title: "Enter my takings for the week",
      detail: `W/E ${i.reportWeekEnding} · no takings recorded yet`,
      href: `${MY_TAKINGS_HREF}?week=${i.reportWeekEnding}`,
      reason: "Your own takings — only you can enter them",
      overdue: i.today > i.reportWeekEnding,
    })
  }
  if (!i.todayHasEntry && !i.currentWeekConfirmed && !i.onHolidayToday) {
    out.push({
      ...owner,
      key: `takings-self-day:${i.barberId}:${i.today}`,
      title: "Log today's takings",
      detail: `${i.today} · nothing logged yet today`,
      href: TODAY_TAKINGS_HREF,
      reason: "Your own takings — only you can enter them",
      overdue: false,
    })
  }
  return out
}

/** Self items are the barber's alone — used to keep them out of anyone else's list. */
export const isSelfTakingsKey = (key: string) =>
  key.startsWith("takings-self-week:") || key.startsWith("takings-self-day:")

// --- Editable window ---------------------------------------------------------

/** ISO date shifted by whole days (UTC arithmetic, no time-zone drift). */
export function shiftIsoDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const previousWeekEnding = (weekEnding: string) => shiftIsoDays(weekEnding, -7)

/**
 * A barber may enter/edit a day if it isn't in the future, falls in the current
 * week or the previous week, and that week hasn't been confirmed by the manager.
 * The previous week stays open so the weekly figure can still be completed after
 * Saturday until the manager signs it off.
 */
export function takingsDateEditable(i: {
  date: string
  today: string
  currentWeekEnding: string
  dateWeekEnding: string
  dateWeekConfirmed: boolean
}): { ok: true } | { ok: false; error: string } {
  if (i.date > i.today) return { ok: false, error: "You can't log takings for a day that hasn't happened yet." }
  const allowed = i.dateWeekEnding === i.currentWeekEnding || i.dateWeekEnding === previousWeekEnding(i.currentWeekEnding)
  if (!allowed) return { ok: false, error: "That week is closed. You can only edit this week or last week." }
  if (i.dateWeekConfirmed) return { ok: false, error: "This week has been signed off by your manager, so takings are locked." }
  return { ok: true }
}

// --- Server-side write authorisation ----------------------------------------

export type TakingsViewer = {
  userId: string
  /** Dashboard (oversight) users may enter on behalf of anyone — existing behaviour. */
  canViewDashboard: boolean
  /** The viewer's own active barber record, if any. */
  ownBarberId: number | null
}

/**
 * Who may write a barber's takings. Non-dashboard users: their own record only.
 * Enforced on the server in every takings write path.
 */
export function canWriteTakingsFor(viewer: TakingsViewer, targetBarberId: number): { ok: true } | { ok: false; error: string } {
  if (!Number.isInteger(targetBarberId) || targetBarberId <= 0) return { ok: false, error: "Barber is required" }
  if (viewer.canViewDashboard) return { ok: true }
  if (viewer.ownBarberId == null) return { ok: false, error: "No barber record is linked to your login" }
  if (viewer.ownBarberId !== targetBarberId) return { ok: false, error: "You can only enter your own takings" }
  return { ok: true }
}

// --- Retry / double-submit dedupe -------------------------------------------

export type RecentLine = { amount: number; method: string; kind: string; createdAtMs: number }
export type CandidateLine = { amount: number; method: string; kind: string }

export const DUPLICATE_LINE_WINDOW_MS = 10_000

/**
 * A retry or double-tap re-sends the same line within seconds. An identical
 * line (same barber/day — the caller scopes `recent`) inside the window is a
 * duplicate and is not inserted again. Two genuine identical cuts a minute
 * apart are still both recorded.
 */
export function isDuplicateLine(recent: RecentLine[], c: CandidateLine, nowMs: number, windowMs = DUPLICATE_LINE_WINDOW_MS): boolean {
  return recent.some(
    (r) =>
      Math.abs(r.amount - c.amount) < 0.005 &&
      r.method === c.method &&
      r.kind === c.kind &&
      nowMs - r.createdAtMs >= 0 &&
      nowMs - r.createdAtMs < windowMs,
  )
}
