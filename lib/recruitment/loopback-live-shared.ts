// Live pipeline rows -> loop-back candidates and stage events. Pure.
//
// The pipeline stores the current stage and when it last changed, not a full
// stage history, so each candidate contributes at most one movement: its move
// into the current stage. Connected is the entry stage and is not a movement.

import { isCandidateType, PIPELINE_STAGES, type PipelineStage } from "./pipeline-shared"
import { CRAWL_KINDS, londonDateOf, type CrawlKind, type LoopbackCandidate, type StageEvent } from "./loopback-shared"

export type LivePipelineRow = {
  id: number
  name: string
  candidateType: string | null
  pipelineStage: string
  createdAt: string
  stageChangedAt: string | null
  crawlKind: string | null
  crawlRunAt: string | null
  sourceRef: string | null
  personnelBarberId: number | null
  startDate: string | null
}

const isStage = (s: string): s is PipelineStage => (PIPELINE_STAGES as readonly string[]).includes(s)
const isCrawl = (s: string | null): s is CrawlKind => s !== null && (CRAWL_KINDS as readonly string[]).includes(s)

export const liveCandidateId = (id: number) => `rc:${id}`

export function liveCandidate(r: LivePipelineRow): LoopbackCandidate {
  const stage = isStage(r.pipelineStage) ? r.pipelineStage : "Connected"
  return {
    id: liveCandidateId(r.id),
    name: r.name,
    candidateType: isCandidateType(r.candidateType) ? r.candidateType : null,
    stage,
    createdOn: londonDateOf(r.createdAt),
    sourceCrawl: isCrawl(r.crawlKind) ? r.crawlKind : null,
    crawlRunAt: r.crawlRunAt,
    sourceRef: r.sourceRef,
    onboardingLoadedOn: stage === "Hired" && r.personnelBarberId !== null && r.stageChangedAt ? londonDateOf(r.stageChangedAt) : null,
    startDate: r.startDate,
    previewSeed: false,
  }
}

export function liveEvent(r: LivePipelineRow): StageEvent | null {
  if (!isStage(r.pipelineStage) || r.pipelineStage === "Connected" || !r.stageChangedAt) return null
  const on = londonDateOf(r.stageChangedAt)
  return { id: `${liveCandidateId(r.id)}:${r.pipelineStage}:${on}`, candidateId: liveCandidateId(r.id), from: null, to: r.pipelineStage, on }
}

export function liveLoopbackInput(rows: LivePipelineRow[]): { candidates: LoopbackCandidate[]; events: StageEvent[] } {
  return {
    candidates: rows.map(liveCandidate),
    events: rows.map(liveEvent).filter((e): e is StageEvent => e !== null),
  }
}
