import { NextResponse } from "next/server"
import { withCronLedger } from "@/lib/cron-ledger"
import {
  autoScheduleOneToOnes,
  autoOpenThreeSixtyCycles,
  syncOneToOneRsvps,
} from "@/lib/team-schedule"
import {
  remindDueOneToOnes,
  escalateOverdueOneToOnes,
  remindPendingReviewers,
  sendHolidayLookaheadEmail,
} from "@/lib/team-notify"
import { getApprovedHolidaysInRange, getManagersWithReports } from "@/lib/team"
import {
  OWNER_EMAILS,
  LEADERSHIP_HOLIDAY_EMAILS,
  isLeadershipHolidayEmail,
  isOwnerEmail,
} from "@/lib/access-types"
import { isOutboundHold } from "@/lib/outbound-hold"
import { isCommEnabled } from "@/lib/comms"
import { runDailyHr } from "@/lib/hr-reminders"
import { ukGateSkipReason } from "@/lib/cron-register-shared"

/** True when `now` (a Saturday) is the LAST Saturday of its month — i.e. adding
 *  a week lands in the next month. Cron can't express "last Saturday", so the
 *  digest runs every Saturday evening and this gate lets only the last one fire. */
function isLastSaturdayOfMonth(now: Date): boolean {
  const plus7 = new Date(now)
  plus7.setUTCDate(now.getUTCDate() + 7)
  return plus7.getUTCMonth() !== now.getUTCMonth()
}

/** First → last day of the month AFTER `now`, plus a "September 2026" label. */
function comingMonthRange(now: Date): { start: string; end: string; label: string } {
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth()
  const first = new Date(Date.UTC(y, m + 1, 1))
  const last = new Date(Date.UTC(y, m + 2, 0))
  return {
    start: first.toISOString().slice(0, 10),
    end: last.toISOString().slice(0, 10),
    label: first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }),
  }
}

export const dynamic = "force-dynamic"
export const maxDuration = 300

/**
 * Team Area scheduler. Triggered daily by Vercel Cron. Idempotent — it only
 * creates a 1-2-1 for barbers who haven't had one in ~28 days, opens at most one
 * 360 cycle per barber per month, and reminds each pending reviewer once, so
 * running it every day is safe.
 *
 * Auth: Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. We also accept
 * a manual ?secret= for testing.
 */
export async function GET(req: Request) {
  return withCronLedger(req, "/api/cron/team", handleCron)
}

async function handleCron(req: Request) {
  const { searchParams } = new URL(req.url)

  const secret = process.env.CRON_SECRET
  if (secret) {
    const auth = req.headers.get("authorization")
    const provided = searchParams.get("secret")
    if (auth !== `Bearer ${secret}` && provided !== secret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  const step = searchParams.get("step")

  // Every job runs only at its intended UK time (lib/cron-register-shared.ts).
  const ukSkip = ukGateSkipReason("/api/cron/team", step, new Date(), searchParams.get("force") === "1")
  if (ukSkip) return NextResponse.json({ ok: true, step, skipped: ukSkip })

  // --- Retention. Daily 03:30 UK. Dry run unless live=1 AND Martin's approval
  // is recorded in RETENTION_PURGE_APPROVAL on production. Sends no email.
  // --- Contract register sweep. Monday 07:00 UK. Missing-contract HR actions +
  // potential-breach flags (never a confirmed breach). Sends no email.
  // dry=1 computes the plan without writing.
  if (step === "contract-sweep") {
    const { runContractSweep } = await import("@/lib/contracts/contract-register")
    return NextResponse.json({ ok: true, step, result: await runContractSweep({ apply: searchParams.get("dry") !== "1" }) })
  }

  // --- 24-hour own pay-confirmation chase (Martin, 24 Dec 2026). Daily 09:00 UK
  // (08:00 + 09:00 UTC, UK-hour gate above). Sends only on production; dry=1
  // computes the plan without sending or writing.
  if (step === "pay-confirm-chase") {
    const { runPayConfirmChase } = await import("@/lib/pay-confirm-chase")
    return NextResponse.json({ ok: true, step, result: await runPayConfirmChase({ dry: searchParams.get("dry") === "1" }) })
  }

  // --- Monthly VLE review flag chase (Martin, 24 Dec 2026). Daily 08:00 UK
  // (07:00 + 08:00 UTC, London-hour gate). Production only; dry=1 plans only.
  if (step === "vle-review-chase") {
    const londonHour = Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(new Date()),
    )
    if (searchParams.get("force") !== "1" && londonHour !== 8) {
      return NextResponse.json({ ok: true, step, skipped: `London hour is ${londonHour}` })
    }
    const { runVleChase } = await import("@/lib/vle/vle-review")
    return NextResponse.json({ ok: true, step, result: await runVleChase({ dry: searchParams.get("dry") === "1" }) })
  }

  if (step === "retention") {
    const { runRetention } = await import("@/lib/retention")
    return NextResponse.json({ ok: true, step, result: await runRetention({ requestedLive: searchParams.get("live") === "1" }) })
  }

  // --- CPD / training-plan chase. Daily at 08:00 UK (approved 21 Dec 2026):
  // two UTC schedules (07:00 + 08:00) cover BST/GMT and the job only runs when
  // it is 08:00 in London. Cadence is idempotent from email_log; dry run
  // unless CPD_CHASE_SEND_ENABLED=1 on production.
  if (step === "cpd-chase") {
    const londonHour = Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(new Date()),
    )
    if (searchParams.get("force") !== "1" && londonHour !== 8) {
      return NextResponse.json({ ok: true, step, skipped: `London hour is ${londonHour}` })
    }
    const { runCpdChase } = await import("@/lib/cpd-chase")
    return NextResponse.json({ ok: true, step, result: await runCpdChase() })
  }

  // --- Decision notifications. Daily at 08:00 UK (07:00 + 08:00 UTC, London-hour
  // gate). Owners + Cosmin on escalation, never Martin. Production only.
  if (step === "decisions-notify") {
    const londonHour = Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(new Date()),
    )
    if (searchParams.get("force") !== "1" && londonHour !== 8) {
      return NextResponse.json({ ok: true, step, skipped: `London hour is ${londonHour}` })
    }
    const { runDecisionNotifications } = await import("@/lib/decisions/notify")
    return NextResponse.json({ ok: true, step, result: await runDecisionNotifications() })
  }

  // --- Stage 9 automation: GOV.UK rules watch + owner exception digests.
  // Blocked in preview and until the Stage 9 migration exists.
  if (step === "automation-daily") {
    const { runAutomationDaily } = await import("@/lib/automation-jobs")
    return NextResponse.json({ ok: true, step, result: await runAutomationDaily() })
  }

  // --- Stage 13: My actions outstanding 5+ days -> RAID (10+ days -> L2).
  // Dry run unless apply=1; writes refuse in preview and before the Stage 13
  // migration. Idempotent per action key. Sends no email.
  if (step === "my-actions-ageing") {
    const { loadRoutedItems } = await import("@/lib/routing/server")
    const { runAgeing } = await import("@/lib/routing/ageing-store")
    const { items, people, dir } = await loadRoutedItems()
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date())
    const run = await runAgeing({ items, people, dir, todayIso: today, apply: searchParams.get("apply") === "1" })
    return NextResponse.json({
      ok: true,
      step,
      mode: run.mode,
      blocked: run.blocked,
      todayIso: run.todayIso,
      summary: run.summary,
      warnings: run.warnings,
    })
  }

  // --- Stage 15: Saturday 00:00 UTC, build the FOLLOWING Sun-Sat pay week's
  // TaxAssist requirement as a Draft pending HR. Never sends. Dry run outside
  // production / before migration. Idempotent per week (scheduled = 1 version).
  if (step === "taxassist-generate") {
    const { isScheduledSlot } = await import("@/lib/taxassist/run-shared")
    const now = new Date()
    if (!isScheduledSlot(now) && searchParams.get("force") !== "1")
      return NextResponse.json({ ok: true, step, skipped: "Not the Saturday 00:00 UTC slot.", sent: 0 })
    const { scheduledGeneration } = await import("@/lib/taxassist/server")
    const dryRun = searchParams.get("dry") === "1"
    return NextResponse.json({ ok: true, step, result: await scheduledGeneration(now, { dryRun }) })
  }

  // --- Stage 11 data feeds: adapter polls, queue retries, exception sync.
  // Blocked in preview and until the Stage 11 migration exists. Sends no email.
  // --- Weekly leaders meeting lifecycle. Never sends email: Cosmin's Muse
  // distributes the agenda from Drive. Blocked on preview / before migration.
  if (step === "leaders-meeting") {
    const { runLeadersMeetingJob } = await import("@/lib/leaders-meeting/store")
    return NextResponse.json({ ok: true, step, result: await runLeadersMeetingJob() })
  }

  if (step === "feeds-poll") {
    const { runFeedsPoll } = await import("@/lib/feeds/poll")
    return NextResponse.json({ ok: true, step, result: await runFeedsPoll() })
  }

  // --- Apprentice pay compliance: checks, reminders, escalations, rate alerts ---
  // Two UTC schedules (08:00 + 09:00) cover 09:00 UK across BST/GMT; the job
  // only runs when it is 09:00 in London, and is idempotent per day anyway.
  if (step === "hr-daily") {
    const londonHour = Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(new Date()),
    )
    if (searchParams.get("force") !== "1" && londonHour !== 9) {
      return NextResponse.json({ ok: true, step, skipped: `London hour is ${londonHour}` })
    }
    try {
      const result = await runDailyHr()
      return NextResponse.json({ ok: true, step, ...result })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error("[cron/team] hr-daily failed", err)
      return NextResponse.json({ ok: false, step, error: message }, { status: 500 })
    }
  }

  // --- Monthly "who's off next month" digest → managers + leadership -----
  // Scheduled every Saturday 18:00; only fires on the LAST Saturday of the
  // month. Leadership/owners (the @lessthanzerobarbers.com senior team) get the
  // WHOLE-COMPANY list; every other manager gets just their OWN team's holiday.
  if (step === "holiday-lookahead") {
    if (isOutboundHold()) return NextResponse.json({ ok: true, step, held: true })
    const now = new Date()
    // The schedule fires every Saturday but only the last one of the month
    // should send. `?force=1` lets us trigger the same digest off-schedule
    // (e.g. to send this month's list after the last Saturday has passed).
    const force = searchParams.get("force") === "1"
    if (!force && !isLastSaturdayOfMonth(now)) {
      return NextResponse.json({ ok: true, step, skipped: "not the last Saturday" })
    }
    const { start, end, label } = comingMonthRange(now)
    const rows = await getApprovedHolidaysInRange(start, end)

    let sent = 0

    // 1) Leadership + owners: the whole company, one shared email.
    const leadership = Array.from(new Set([...LEADERSHIP_HOLIDAY_EMAILS, ...OWNER_EMAILS]))
    sent += await sendHolidayLookaheadEmail({
      recipients: leadership,
      subject: `Who's off in ${label}`,
      title: `Who's off in ${label}`,
      intro: `Advance notice of everyone with approved holiday next month (${label}), across all shops.`,
      rangeLabel: label,
      rows,
      kind: "team-holiday-lookahead",
    })

    // 2) Every other manager: only their own team's bookings.
    const managers = await getManagersWithReports()
    let managerEmails = 0
    for (const m of managers) {
      if (!m.email) continue
      // Leadership already received the full company-wide list above.
      if (isLeadershipHolidayEmail(m.email) || isOwnerEmail(m.email)) continue
      const mine = rows.filter((r) => m.barberIds.includes(r.barberId))
      sent += await sendHolidayLookaheadEmail({
        recipients: [m.email],
        subject: `Your team's holiday in ${label}`,
        title: `Your team off in ${label}`,
        intro: `Advance notice of your team's approved holiday next month (${label}).`,
        rangeLabel: label,
        rows: mine,
        kind: "team-holiday-lookahead",
      })
      managerEmails++
    }

    return NextResponse.json({
      ok: true,
      step,
      sent,
      managerEmails,
      bookings: rows.length,
      range: { start, end },
    })
  }

  // --- On-demand "who's off — rest of the year" → Martin + Cosmin --------
  // Not on a schedule; triggered manually. Every approved holiday from today
  // through 31 Dec of the current year.
  if (step === "holiday-schedule") {
    if (isOutboundHold()) return NextResponse.json({ ok: true, step, held: true })
    const now = new Date()
    const year = now.getUTCFullYear()
    const start = now.toISOString().slice(0, 10)
    const end = `${year}-12-31`
    const rows = await getApprovedHolidaysInRange(start, end)
    const sent = await sendHolidayLookaheadEmail({
      recipients: [...OWNER_EMAILS],
      subject: `Holiday booked — rest of ${year}`,
      title: `Who's off — rest of ${year}`,
      intro: `Here's every approved holiday booking between today and the end of ${year}, across all shops.`,
      rangeLabel: `Today → 31 Dec ${year}`,
      rows,
      kind: "team-holiday-schedule",
    })
    return NextResponse.json({ ok: true, step, sent, bookings: rows.length, range: { start, end } })
  }

  const held = isOutboundHold()
  // Scheduling + RSVP sync are record-keeping (not chase messages) so they keep
  // running; only the outbound reminders honour the hold + per-channel toggles.
  const threeSixtyOn = !held && (await isCommEnabled("three-sixty"))
  const oneToOneOn = !held && (await isCommEnabled("one-to-one"))

  try {
    const oneToOnes = await autoScheduleOneToOnes()
    const threeSixties = await autoOpenThreeSixtyCycles()
    // Chase 360 reviewers who haven't responded (the 360 gates the 1-2-1).
    const reviewerReminders = threeSixtyOn ? await remindPendingReviewers() : 0
    // Pull accept/decline responses back from Google Calendar so leadership
    // sees RSVP status in the app.
    const rsvpUpdates = await syncOneToOneRsvps()
    // 1-2-1 reminders (due soon) + overdue escalation. Both idempotent.
    const reminders = oneToOneOn ? await remindDueOneToOnes(2) : 0
    const overdue = oneToOneOn ? await escalateOverdueOneToOnes() : 0
    return NextResponse.json({
      ok: true,
      oneToOnes,
      threeSixties,
      reviewerReminders,
      rsvpUpdates,
      reminders,
      overdue,
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error"
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
