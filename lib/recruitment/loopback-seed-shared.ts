// PREVIEW SEED — the already-reported 21 Dec 2026 crawl list only, taken from the
// PR #45 load plan (CRAWL_21_DEC_SHOPS + CRAWL_21_DEC_TRAINEES). Never loaded into
// production. No names, handles, shops, counts, crawl times or seen.json IDs are
// added beyond what was reported.

import { CRAWL_21_DEC_SHOPS, CRAWL_21_DEC_TRAINEES, type CrawlCandidate } from "./pipeline-shared"
import type { CrawlKind, LoopbackCandidate, StageEvent } from "./loopback-shared"

export const PREVIEW_SEED_LABEL = "PREVIEW SEED"
export const PREVIEW_SEED_WEEK = "2026-12-21"

const toSeed = (c: CrawlCandidate, crawl: CrawlKind, n: number): LoopbackCandidate => ({
  id: `SEED-21DEC-${String(n).padStart(2, "0")}`,
  name: c.name,
  candidateType: c.candidateType ?? null,
  stage: "Connected",
  createdOn: c.sourceCrawlDate,
  sourceCrawl: crawl,
  crawlRunAt: null,
  sourceRef: null,
  onboardingLoadedOn: null,
  startDate: null,
  previewSeed: true,
})

export function previewSeed(): { candidates: LoopbackCandidate[]; events: StageEvent[] } {
  const candidates = [
    ...CRAWL_21_DEC_SHOPS.map((c, i) => toSeed(c, "barbers", i + 1)),
    ...CRAWL_21_DEC_TRAINEES.map((c, i) => toSeed(c, "training", CRAWL_21_DEC_SHOPS.length + i + 1)),
  ]
  const events: StageEvent[] = candidates.map((c) => ({
    id: `${c.id}-EV1`,
    candidateId: c.id,
    from: null,
    to: "Connected",
    on: c.createdOn,
  }))
  return { candidates, events }
}

/**
 * The brief listed "8 pipeline + 5 training prospects + 0 apprenticeship leads"
 * for 21 Dec. The 8 already include the 5 trainees from the training crawl
 * (Martin typed them barber chair/job, HR mailbox), so there are 8 people, not 13.
 */
export const SEED_RECONCILIATION = {
  briefStated: { pipeline: 8, trainingProspects: 5, apprenticeshipLeads: 0 },
  pr45LoadPlan: { shopCrawl: CRAWL_21_DEC_SHOPS.length, trainingCrawlTrainees: CRAWL_21_DEC_TRAINEES.length },
  distinctPeople: CRAWL_21_DEC_SHOPS.length + CRAWL_21_DEC_TRAINEES.length,
  explanation:
    "The 5 training-crawl trainees are part of the 8, not extra. They count once, as barber-chair candidates (Capacity + People). Training-type candidates from 21 Dec = 0. Apprenticeship leads reported = 0. The 3 shop-crawl candidates have no type yet and are reported as type not set.",
} as const

export const SEED_MISSING_FIELDS = [
  "crawl run time (schedule is Mon 09:30 / 10:00 / 11:00; actual times not supplied)",
  "seen.json ID and source URL for every candidate",
  "candidate type, handle, channel and location for Rowan Stancer, Sam's Mobile, Trimz by Kenzo",
  "channel and specific work liked for all 8",
] as const
