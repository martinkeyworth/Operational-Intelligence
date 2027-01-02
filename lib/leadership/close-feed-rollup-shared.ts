// The leadership weekly view's Training lines, resolved with the SAME close-line
// rules as the submission tracker (close page + board report): a received feed
// figure (0 included) completes a line the owner hasn't completed by hand, and a
// manual entry always wins. Pure, so the tests exercise exactly what the loader runs.

import type { BrandBucket } from "@/lib/brands/brand-shared"
import { academyThroughputLine, trainingKpiLine, type CloseFeedValues } from "@/lib/close-feeds-shared"

export type RollupPart = { bucket: BrandBucket; expected: number; entered: number }

function group(list: readonly { bucket: BrandBucket; entered: boolean }[]): RollupPart[] {
  const m = new Map<BrandBucket, RollupPart>()
  for (const x of list) {
    const cur = m.get(x.bucket) ?? { bucket: x.bucket, expected: 0, entered: 0 }
    cur.expected += 1
    if (x.entered) cur.entered += 1
    m.set(x.bucket, cur)
  }
  return [...m.values()]
}

/** "Training week (Academy learners)": one line per training site. */
export function trainingWeeksRollup(args: {
  sites: readonly { id: number; bucket: BrandBucket; manualEntered: boolean; manualConfirmed: boolean }[]
  feeds: CloseFeedValues
}): { parts: RollupPart[]; usedFeed: boolean; note: string } {
  const lines = args.sites.map((s) => ({
    bucket: s.bucket,
    line: academyThroughputLine({
      manualEntered: s.manualEntered,
      manualConfirmed: s.manualConfirmed,
      vleApprentices: args.feeds.academyVleApprentices,
    }),
  }))
  const fromFeed = lines.find((l) => l.line.source === "feed")
  return {
    parts: group(lines.map((l) => ({ bucket: l.bucket, entered: l.line.submitted }))),
    usedFeed: !!fromFeed,
    note: fromFeed ? fromFeed.line.detail : "",
  }
}

/**
 * "Weekly area inputs": the Training bucket is one close line (the Training
 * weekly KPIs). When the owner hasn't entered every KPI and the Classroom
 * learner count has been received, that line is complete, so every Training
 * pair counts as reported. Other areas are untouched.
 */
export function areaInputsRollup(args: {
  pairs: readonly { bucket: BrandBucket; entered: boolean }[]
  feeds: CloseFeedValues
}): { parts: RollupPart[]; usedFeed: boolean; note: string } {
  const training = args.pairs.filter((p) => p.bucket === "training")
  const line = trainingKpiLine({
    enteredCount: training.filter((p) => p.entered).length,
    total: training.length,
    learners: args.feeds.trainingLearners,
  })
  const usedFeed = training.length > 0 && line.source === "feed"
  const pairs = usedFeed ? args.pairs.map((p) => (p.bucket === "training" ? { ...p, entered: true } : p)) : args.pairs
  return { parts: group(pairs), usedFeed, note: usedFeed ? `Training: ${line.detail}` : "" }
}
