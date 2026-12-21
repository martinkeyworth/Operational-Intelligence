// Booksy per-staff review figures, read by hand from the Booksy Biz app.
// Booksy has no merchant API (see lib/feeds/registry-shared.ts "booksy"), so
// rows are added here only from a real read of the business account, each with
// the date it was read. Nothing is estimated: if Booksy shows only current
// totals, periodReviewCount / starSplit stay null and the UI says "totals only".
// Reviews are never replied to from this app.

export type BooksyStarSplit = { fourToFive: number; threeOrLower: number }

export type BooksyReviewSnapshotRow = {
  /** Booksy snapshot person key (same keys as the utilisation snapshot). */
  ref: string
  siteId: number
  rating: number | null
  totalReviews: number | null
  /** Honest label for what the figures cover, e.g. "All-time totals as shown in Booksy Biz". */
  periodLabel: string
  periodReviewCount: number | null
  starSplit: BooksyStarSplit | null
  themes: string[]
  readOn: string
  source: string
}

/** Empty until review figures are read from the Booksy business account. */
export const BOOKSY_REVIEW_SNAPSHOT: readonly BooksyReviewSnapshotRow[] = []
