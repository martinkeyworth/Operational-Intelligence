import "server-only"
import { ensureBarberForUser } from "@/lib/team"
import {
  getBarberDailyWeek,
  getBarberLinesForDate,
  getBarberWeekBreakdown,
  isSiteWeekConfirmed,
  RETAIL_COMMISSION_PER_ITEM,
  type TakingsBreakdown,
  type TakingsLine,
} from "@/lib/daily-takings"
import { getCurrentOneToOne, getPlanForBarber } from "@/lib/learning"
import { getMyWork } from "@/lib/my-work"
import { getCycleForPeriod, getCycleProgress } from "@/lib/three-sixty"
import { currentPeriod } from "@/lib/learning-types"
import { weekEndingFor, weekDates, todayIso } from "@/lib/format"
import { previousWeekEnding } from "@/lib/takings-self-shared"
import type { AccessUser } from "@/lib/access-types"

/** One selectable day in the current week (from week start up to today). */
export type TodayWeekDay = {
  date: string
  /** Short weekday label, e.g. "Mon". */
  weekday: string
  /** Day of month, e.g. "21". */
  dayNum: string
  isToday: boolean
  isSelected: boolean
  /** Whether the barber has any lines logged on this day. */
  hasEntries: boolean
}

// ---------------------------------------------------------------------------
// The "Today" screen: what a barber sees on login if they pick Daily input.
// Two things only — (1) enter TODAY's cash + card, and (2) a personal RAG of
// their own outstanding obligations (takings, weekly confirmation, KPIs, L&D,
// 1-2-1, and any RAID actions assigned to them), each linking to where it's
// resolved. No wider dashboard noise.
// ---------------------------------------------------------------------------

export type TodayRag = "red" | "amber" | "green"

export type TodayItem = {
  kind: string
  label: string
  detail: string
  rag: TodayRag
  href: string
}

export type TodayData = {
  barberId: number
  barberName: string
  siteId: number
  /** Today's date (UK). */
  today: string
  /** The day currently being viewed/edited (defaults to today). */
  selectedDate: string
  weekEnding: string
  /** True once the manager has signed off this week — takings are then locked. */
  weekConfirmed: boolean
  /** The current week's days, up to today, for the day picker. */
  weekDays: TodayWeekDay[]
  /** Lines logged on the selected day. */
  dayLines: TakingsLine[]
  dayCash: number
  dayCard: number
  dayTips: number
  dayNoShows: number
  /** Retail selling-price total for the selected day + items sold + the
   *  barber's £2.50-per-item commission for the day. */
  dayRetailSales: number
  dayRetailItems: number
  dayRetailCommission: number
  weekCash: number
  weekCard: number
  weekTotal: number
  weekTips: number
  weekNoShows: number
  /** Retail running totals for the week: selling-price total, item count and
   *  the barber's commission (items × £2.50). */
  weekRetailSales: number
  weekRetailItems: number
  weekRetailCommission: number
  /** Week running totals split by cash/card for cuts, tips, no-shows, retail. */
  weekBreakdown: TakingsBreakdown
  /** Barber's take-home guide: revenue split + 100% of tips. */
  items: TodayItem[]
  outstandingCount: number
}

/** Assemble the Today screen for the signed-in user (barber-centric).
 *  `selectedDateArg` (optional) lets the barber view/edit an earlier day of the
 *  current week; it is clamped to a valid current-week day no later than today. */
export async function getTodayForBarber(
  user: AccessUser,
  selectedDateArg?: string,
): Promise<TodayData> {
  const barber = await ensureBarberForUser({
    id: user.id,
    name: user.name,
    email: user.email,
  })

  const today = todayIso()
  const currentWeekEnding = weekEndingFor(today)
  // Last week stays reachable (until the manager signs it off) so a barber can
  // still complete the weekly figure after Saturday.
  const lastWeekEnding = previousWeekEnding(currentWeekEnding)
  const requestedWeek =
    selectedDateArg && /^\d{4}-\d{2}-\d{2}$/.test(selectedDateArg) ? weekEndingFor(selectedDateArg) : null
  const weekEnding =
    requestedWeek === lastWeekEnding && !(await isSiteWeekConfirmed(barber.siteId, lastWeekEnding))
      ? lastWeekEnding
      : currentWeekEnding
  const allWeekDates = weekDates(weekEnding) // Sun→Sat
  // Only days up to today are selectable (no future days).
  const selectableDates = allWeekDates.filter((d) => d <= today)

  // Clamp the requested day to a valid day of the chosen week, else default.
  const selectedDate =
    selectedDateArg && selectableDates.includes(selectedDateArg)
      ? selectedDateArg
      : weekEnding === currentWeekEnding
        ? today
        : selectableDates[selectableDates.length - 1]

  const days = await getBarberDailyWeek(barber.id, weekEnding)
  const dayLines = await getBarberLinesForDate(barber.id, selectedDate)
  const todayLines =
    selectedDate === today
      ? dayLines
      : await getBarberLinesForDate(barber.id, today)
  const weekConfirmed = await isSiteWeekConfirmed(barber.siteId, weekEnding)
  const weekBreakdown = await getBarberWeekBreakdown(barber.id, weekEnding)

  // Which days already have entries (for the picker dots).
  const daysWithEntries = new Set(
    days
      .filter(
        (d) =>
          d.cash > 0 ||
          d.card > 0 ||
          d.tips > 0 ||
          d.unconfirmedNoShows > 0 ||
          d.retailItems > 0,
      )
      .map((d) => d.date),
  )
  const weekDayItems: TodayWeekDay[] = selectableDates.map((d) => {
    const dt = new Date(d + "T00:00:00")
    return {
      date: d,
      weekday: dt.toLocaleDateString("en-GB", { weekday: "short" }),
      dayNum: dt.toLocaleDateString("en-GB", { day: "numeric" }),
      isToday: d === today,
      isSelected: d === selectedDate,
      hasEntries: daysWithEntries.has(d),
    }
  })

  // Revenue = cut lines only (by method). Tips + no-shows are tracked apart:
  // no-shows are unconfirmed until weekly sign-off, tips never split.
  const cuts = dayLines.filter((l) => l.kind === "cut")
  const dayCash = cuts
    .filter((l) => l.method === "cash")
    .reduce((s, l) => s + l.amount, 0)
  const dayCard = cuts
    .filter((l) => l.method === "card")
    .reduce((s, l) => s + l.amount, 0)
  const dayTips = dayLines
    .filter((l) => l.kind === "tip")
    .reduce((s, l) => s + l.amount, 0)
  const dayNoShows = dayLines
    .filter((l) => l.kind === "no_show")
    .reduce((s, l) => s + l.amount, 0)
  const dayRetailLines = dayLines.filter((l) => l.kind === "retail")
  const dayRetailSales = dayRetailLines.reduce((s, l) => s + l.amount, 0)
  const dayRetailItems = dayRetailLines.length
  const dayRetailCommission = dayRetailItems * RETAIL_COMMISSION_PER_ITEM
  const enteredToday = todayLines.length > 0

  const weekCash = days.reduce((s, d) => s + d.cash, 0)
  const weekCard = days.reduce((s, d) => s + d.card, 0)
  const weekTips = days.reduce((s, d) => s + d.tips, 0)
  const weekNoShows = days.reduce((s, d) => s + d.unconfirmedNoShows, 0)
  const weekRetailSales = days.reduce((s, d) => s + d.retailSales, 0)
  const weekRetailItems = days.reduce((s, d) => s + d.retailItems, 0)
  const weekRetailCommission = weekRetailItems * RETAIL_COMMISSION_PER_ITEM

  const items: TodayItem[] = []

  // 1. Today's takings — the primary prompt. Green once at least one cut is in.
  items.push(
    enteredToday
      ? {
          kind: "takings-today",
          label: "Today's takings",
          detail: `${todayLines.length} entr${todayLines.length === 1 ? "y" : "ies"} logged today. Add cuts, no-shows and tips above as you go.`,
          rag: "green",
          href: "#today-input",
        }
      : {
          kind: "takings-today",
          label: "Log today's takings",
          detail: "Add each cut, no-show and tip above as it happens.",
          rag: "amber",
          href: "#today-input",
        },
  )

  // 2. This barber's own 1-2-1 for the current period.
  const oneToOne = await getCurrentOneToOne(barber.id)
  if (!oneToOne) {
    items.push({
      kind: "one-to-one",
      label: "Monthly 1-2-1",
      detail: "Not scheduled yet for this month.",
      rag: "amber",
      href: "/team",
    })
  } else if (oneToOne.status !== "Completed") {
    const overdue =
      oneToOne.dueOn != null && String(oneToOne.dueOn) < today
    // Barber's own prep still to do?
    const prepDone = oneToOne.selfPrep != null
    items.push({
      kind: "one-to-one",
      label: prepDone ? "1-2-1 booked" : "Prep for your 1-2-1",
      detail: prepDone
        ? "Your self-prep is in. Awaiting your 1-2-1."
        : "Add your self-prep and self-scoring before your 1-2-1.",
      rag: overdue ? "red" : prepDone ? "green" : "amber",
      href: "/team",
    })
  }

  // 2b. This barber's 360 for the current period — they must nominate 5
  //     reviewers, and their feedback drives the PBC rating. If the window
  //     closes with nobody nominated the PBC defaults to the lowest score, so
  //     surfacing this here is important.
  try {
    const cycle = await getCycleForPeriod(barber.id, currentPeriod())
    if (cycle && cycle.status === "Open") {
      const { nominated } = await getCycleProgress(cycle.id)
      const overdue = cycle.dueOn != null && String(cycle.dueOn) < today
      if (nominated === 0) {
        items.push({
          kind: "three-sixty",
          label: "Nominate your 360 reviewers",
          detail: overdue
            ? "Overdue — pick 5 people to give feedback for your review. Without this your rating defaults to the lowest score."
            : "Pick 5 people to give feedback for your review — their input drives your PBC rating.",
          rag: overdue ? "red" : "amber",
          href: "/team#three-sixty",
        })
      } else if (nominated < 5) {
        items.push({
          kind: "three-sixty",
          label: "Finish nominating your 360 reviewers",
          detail: `${nominated}/5 nominated. Add the rest so their feedback can shape your review.`,
          rag: overdue ? "red" : "amber",
          href: "/team#three-sixty",
        })
      } else {
        items.push({
          kind: "three-sixty",
          label: "360 reviewers nominated",
          detail: "All 5 reviewers are invited. Their feedback feeds your review.",
          rag: "green",
          href: "/team#three-sixty",
        })
      }
    }
  } catch {
    // No cycle / lookup issue — simply nothing to prompt here.
  }

  // 3. This barber's L&D plan review.
  try {
    const plan = await getPlanForBarber(barber.id)
    if (plan.reviewDue) {
      items.push({
        kind: "ld-review",
        label: "Development plan review",
        detail: "Your learning plan is due a review.",
        rag: "amber",
        href: "/team",
      })
    }
  } catch {
    // A barber without a plan yet simply has nothing to show here.
  }

  // 4. RAID actions assigned to me + weekly submissions for any role I hold.
  //    getMyWork already scopes these to the signed-in user.
  const work = await getMyWork(user)
  for (const a of work.assigned) {
    items.push({
      kind: "action",
      label: a.title,
      detail: `${a.areaLabel}${a.siteName ? ` · ${a.siteName}` : ""} — ${a.reasons.join(", ")}`,
      rag: a.rag === "red" ? "red" : "amber",
      href: "/governance?tab=actions",
    })
  }
  for (const s of work.submissions) {
    items.push({
      kind: "submission",
      label: s.label,
      detail: s.detail,
      rag: "amber",
      href: s.href,
    })
  }

  const outstandingCount = items.filter((i) => i.rag !== "green").length

  return {
    barberId: barber.id,
    barberName: barber.name,
    siteId: barber.siteId,
    today,
    selectedDate,
    weekEnding,
    weekConfirmed,
    weekDays: weekDayItems,
    dayLines,
    dayCash,
    dayCard,
    dayTips,
    dayNoShows,
    dayRetailSales,
    dayRetailItems,
    dayRetailCommission,
    weekCash,
    weekCard,
    weekTotal: weekCash + weekCard,
    weekTips,
    weekNoShows,
    weekRetailSales,
    weekRetailItems,
    weekRetailCommission,
    weekBreakdown,
    items,
    outstandingCount,
  }
}
