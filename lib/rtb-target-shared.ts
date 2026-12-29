// Single source for a site's weekly RTB (Ready-To-Bank / house rent) target.
//
// Expected RTB = apprentice-aware RTB headcount × £ per barber, where the RTB
// headcount is lib/apprentice-target-shared.ts rtbHeadcount() (apprentice weeks
// count 0) and £ per barber is the site's stored rtb_per_barber (default £500).
// The site page (capacity card), the Governance RTB action and the dashboard /
// board figures all call this, so they cannot disagree.

export const DEFAULT_RTB_PER_BARBER = 500

export function rtbPerBarberFor(stored: number | string | null | undefined): number {
  const n = Number(stored)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RTB_PER_BARBER
}

export function siteRtbExpected(rtbHeadcount: number, storedPerBarber: number | string | null | undefined): number {
  return Math.round(rtbHeadcount * rtbPerBarberFor(storedPerBarber) * 100) / 100
}

/** Whole pounds, rounded the same way fmtGBP displays them (half away from zero). */
export function displayPounds(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n))
}

/**
 * Shortfall/surplus as displayed: computed from the displayed (rounded) figures
 * so "actual − expected" always equals the arithmetic of what the user sees.
 * Negative = shortfall.
 */
export function displayedRtbDifference(actual: number, expected: number): number {
  return displayPounds(actual) - displayPounds(expected)
}
