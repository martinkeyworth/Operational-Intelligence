import type { PersonSummary } from "./compute-shared"

type SummaryInput = { barberId: number | null; name: string; summary: PersonSummary }

export type NmwComplianceSummary = {
  people: number
  peopleBelow: { barberId: number | null; name: string; weeks: number; shortfall: number }[]
  peopleZeroHeadroom: number
  peopleInsufficient: number
  weeksBelow: number
  weeksZeroHeadroom: number
  weeksInsufficient: number
  shortfall: number
}

/** Person-level roll-up for the compliance page; below-NMW people sorted by largest shortfall. */
export function summariseForCompliance(people: SummaryInput[]): NmwComplianceSummary {
  const peopleBelow = people
    .filter((p) => p.summary.below > 0)
    .map((p) => ({ barberId: p.barberId, name: p.name, weeks: p.summary.below, shortfall: p.summary.shortfall }))
    .sort((a, b) => b.shortfall - a.shortfall || a.name.localeCompare(b.name))
  const sum = (f: (s: PersonSummary) => number) => people.reduce((t, p) => t + f(p.summary), 0)
  return {
    people: people.length,
    peopleBelow,
    peopleZeroHeadroom: people.filter((p) => p.summary.zeroHeadroom > 0).length,
    peopleInsufficient: people.filter((p) => p.summary.insufficient > 0).length,
    weeksBelow: sum((s) => s.below),
    weeksZeroHeadroom: sum((s) => s.zeroHeadroom),
    weeksInsufficient: sum((s) => s.insufficient),
    shortfall: Math.round(sum((s) => s.shortfall) * 100) / 100,
  }
}
