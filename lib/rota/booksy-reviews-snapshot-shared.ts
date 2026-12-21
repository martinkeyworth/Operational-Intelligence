// Booksy per-staff review figures. Booksy has no merchant API (see
// lib/feeds/registry-shared.ts "booksy"), so each weekly snapshot is a real
// read of the Booksy profiles, dated, and appended here at the Monday refresh.
// Figures are stored exactly as supplied — never recomputed or estimated.
// Star splits are recorded only where the read stated them. Reviews are never
// replied to from this app.

export type BooksyStarSplit = { fourToFive: number; threeOrLower: number }

export type BooksyReviewSnapshotRow = {
  /** Booksy snapshot person key (same keys as the utilisation snapshot). */
  ref: string
  siteId: number
  rating: number | null
  totalReviews: number | null
  /** Honest label for what the period figures cover. */
  periodLabel: string
  periodReviewCount: number | null
  periodRating: number | null
  starSplit: BooksyStarSplit | null
  themes: string[]
  readOn: string
  source: string
}

export type BooksyShopReviewTotal = {
  siteId: number
  siteName: string
  totalReviews: number
  avgRating: number
  /** Reviews naming former staff, not attributable to anyone current. */
  unattributedFormerStaff: number
}

export type BooksyReviewSnapshot = {
  id: string
  /** Monday the snapshot week starts. */
  weekCommencing: string
  extractedOn: string
  source: string
  periodLabel: string
  coverageNote: string
  shops: BooksyShopReviewTotal[]
  rows: BooksyReviewSnapshotRow[]
}

const SOURCE = "Booksy public profiles (read-only)"
const PERIOD_90D = "Last 90 days (22 Sep–21 Dec 2026)"
const READ_ON = "2026-12-21"

const row = (
  ref: string,
  siteId: number,
  allTime: number,
  avg: number,
  d90: number,
  d90Avg: number,
  split: BooksyStarSplit | null = null,
): BooksyReviewSnapshotRow => ({
  ref,
  siteId,
  rating: avg,
  totalReviews: allTime,
  periodLabel: PERIOD_90D,
  periodReviewCount: d90,
  periodRating: d90Avg,
  starSplit: split,
  themes: [],
  readOn: READ_ON,
  source: SOURCE,
})

export const BOOKSY_REVIEWS_2026_12_21: BooksyReviewSnapshot = {
  id: "BOOKSY-REVIEWS-2026-12-21",
  weekCommencing: "2026-12-21",
  extractedOn: READ_ON,
  source: SOURCE,
  periodLabel: PERIOD_90D,
  coverageNote:
    "Current staff only. About 1,218 Soresby and 376 Woodseats reviews name former staff who are not in Booksy's current staff filter, so they cannot be attributed to anyone.",
  shops: [
    { siteId: 1, siteName: "LTZ Soresby", totalReviews: 1981, avgRating: 4.97, unattributedFormerStaff: 1218 },
    { siteId: 3, siteName: "LTZ Woodseats", totalReviews: 748, avgRating: 4.99, unattributedFormerStaff: 376 },
  ],
  rows: [
    row("cosmin", 1, 298, 4.98, 62, 5.0, { fourToFive: 62, threeOrLower: 0 }),
    row("mario", 1, 234, 4.94, 58, 4.98, { fourToFive: 58, threeOrLower: 0 }),
    row("ravi", 1, 117, 5.0, 38, 5.0),
    row("alex", 1, 73, 4.97, 40, 5.0),
    row("lewis", 1, 35, 4.97, 24, 4.96, { fourToFive: 24, threeOrLower: 0 }),
    row("ellis", 1, 6, 5.0, 5, 5.0),
    row("wendy", 3, 310, 5.0, 47, 5.0),
    row("luke", 3, 45, 5.0, 36, 5.0),
    row("logan", 3, 17, 5.0, 16, 5.0),
  ],
}

/** Oldest first. Append the next dated snapshot at each Monday refresh. */
export const BOOKSY_REVIEW_SNAPSHOTS: readonly BooksyReviewSnapshot[] = [BOOKSY_REVIEWS_2026_12_21]

/** Latest snapshot's rows (used by the per-site review detail). */
export const BOOKSY_REVIEW_SNAPSHOT: readonly BooksyReviewSnapshotRow[] = BOOKSY_REVIEW_SNAPSHOTS.at(-1)?.rows ?? []
