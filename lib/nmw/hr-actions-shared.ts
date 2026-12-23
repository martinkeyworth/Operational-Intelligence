import type { Person, RoutedItem, RoutingDirectory } from "@/lib/routing/routing-shared"
import type { PersonSummary, PersonWeek } from "./compute-shared"
import { APPRENTICE_AUDIT_ACTION } from "./history-shared"

/** Day before the next statutory uprating; zero-headroom pay must be raised by then. */
export const NMW_UPRATING_PREP_DUE = "2027-03-31"
export const NMW_PAGE = "/admin/compliance/nmw"

export type NmwActionInput = {
  barberId: number | null
  name: string
  active: boolean
  weeks: PersonWeek[]
  summary: PersonSummary
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
export const nmwPersonRef = (barberId: number | null, name: string) => (barberId != null ? `b${barberId}` : slug(name))
export const nmwPersonAnchor = (barberId: number | null, name: string) => `nmw-person-${nmwPersonRef(barberId, name)}`

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const gbp = (n: number) => `£${n.toFixed(2)}`
const weekEnd = (w: PersonWeek) => w.periodEnd ?? w.payDate

/**
 * HR's NMW work, one item per person per problem: arrears owed, records that
 * can't be checked, and pay sitting exactly at the minimum. Owned by the HR lead
 * only; with no HR lead it goes to Cosmin's unrouted queue. Never the CEO.
 */
export function buildNmwHrActions(people: NmwActionInput[], dir: RoutingDirectory, today: string): RoutedItem[] {
  const ceoId = dir.ceo?.userId ?? null
  const hr: Person | null = dir.hr && dir.hr.userId !== ceoId ? dir.hr : null
  const coo: Person | null = dir.coo && dir.coo.userId !== ceoId ? dir.coo : null
  const owner = hr ?? coo
  if (!owner) return []

  const base = (key: string, title: string, detail: string, anchor: string, dueDate: string): RoutedItem => ({
    key,
    category: "HR",
    title,
    detail,
    href: `${NMW_PAGE}#${anchor}`,
    siteId: null,
    ownerUserIds: [owner.userId],
    ownerLabel: owner.name,
    rule: hr ? "hr" : "unrouted",
    reason: hr ? "NMW compliance is owned by the HR lead (Luke)" : "No HR lead on record: Cosmin's unrouted queue",
    unrouted: !hr,
    escalated: false,
    overdue: dueDate < today,
    dueDate,
  })

  const out: RoutedItem[] = []
  for (const p of people) {
    const ref = nmwPersonRef(p.barberId, p.name)
    const anchor = nmwPersonAnchor(p.barberId, p.name)
    const s = p.summary

    if (s.below > 0) {
      const below = p.weeks.filter((w) => w.outcome.result === "BELOW_NMW")
      const ends = below.map(weekEnd).filter((d): d is string => !!d).sort()
      const listed = below.map((w) => `${weekEnd(w) ?? "date unknown"} ${gbp(w.outcome.shortfall)}`).join(", ")
      out.push({
        ...base(
          `nmw-below:${ref}`,
          `Pay NMW arrears to ${p.name}: ${gbp(s.shortfall)} over ${s.below} ${s.below === 1 ? "week" : "weeks"}`,
          `Below minimum wage: ${listed}. Pay the shortfall, or correct the record if the dates or hours are wrong.`,
          anchor,
          ends[0] ? addDays(ends[0], 7) : today,
        ),
        createdAt: ends[0] ?? null,
      })
    }

    if (s.insufficient > 0) {
      const gaps = s.topGaps.length ? ` Missing: ${s.topGaps.join("; ")}.` : ""
      out.push(
        base(
          `nmw-records:${ref}`,
          `Complete NMW records for ${p.name}: ${s.insufficient} ${s.insufficient === 1 ? "week" : "weeks"} can't be checked`,
          `HMRC can ask for 6 years of pay records.${gaps}`,
          anchor,
          APPRENTICE_AUDIT_ACTION.dueDate,
        ),
      )
    }

    if (p.active && s.zeroHeadroom > 0) {
      out.push(
        base(
          `nmw-headroom:${ref}`,
          `Review ${p.name}'s pay rate: paid exactly the minimum in ${s.zeroHeadroom} ${s.zeroHeadroom === 1 ? "week" : "weeks"}`,
          "Any unpaid time or deduction takes these weeks below NMW, and the rate must rise at the 1 April uprating.",
          anchor,
          NMW_UPRATING_PREP_DUE,
        ),
      )
    }
  }
  return out
}
