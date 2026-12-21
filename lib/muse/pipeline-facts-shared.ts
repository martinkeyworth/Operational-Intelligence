// Muse fact-pack inputs for the recruitment pipeline loop-back. Same pattern as
// the other facts: numbers computed in code, cited by fact ID, each with the
// record IDs it was counted from. Missing data stays missing (actual null).
// Not added to the live Muse loader (lib/muse/inputs.ts) until approved.

import type { Fact, FactArea, FactInput, FactPack } from "./fact-pack-shared"
import { CANDIDATE_TYPE_LABEL, FOLLOW_UP_OWNERS, PIPELINE_STAGES } from "@/lib/recruitment/pipeline-shared"
import { AREA_LABEL, type Counted, type WeeklyLoopback } from "@/lib/recruitment/loopback-shared"

const FOLLOW_UP_OWNERS_NAMES = FOLLOW_UP_OWNERS.map((o) => o.name).join(" + ")

export const PIPELINE_FACT_PREFIX = "pipeline."

export type PipelineFactSource = { available: boolean; previewSeed: boolean; reason?: string }

function fact(
  key: string,
  area: FactArea,
  label: string,
  c: Counted | null,
  ctx: { week: string; owner: string; type: string; areaName: string; src: PipelineFactSource },
): FactInput {
  const missing = !ctx.src.available || c === null
  return {
    key,
    area,
    scope: { kind: "group", name: ctx.areaName },
    label,
    unit: "count",
    actual: missing ? null : c!.count,
    period: `w/c ${ctx.week}`,
    source: ctx.src.previewSeed ? "PREVIEW SEED · 21 Dec crawl list (PR #45 load plan)" : "recruitment pipeline records",
    recordIds: missing ? [] : c!.ids,
    freshness: missing ? "missing" : ctx.src.previewSeed ? "manual" : "live",
    sampleSize: missing ? null : c!.count,
    note: [
      `Area ${ctx.areaName}`,
      `owner ${ctx.owner}`,
      `candidate type ${ctx.type}`,
      `week commencing ${ctx.week}`,
      ctx.src.previewSeed ? "PREVIEW SEED — not production data" : null,
      missing ? `missing: ${ctx.src.reason ?? "no pipeline record for this figure"}` : null,
    ]
      .filter(Boolean)
      .join("; "),
  }
}

export function pipelineFactInputs(r: WeeklyLoopback, src: PipelineFactSource): FactInput[] {
  const week = r.weekCommencing
  const out: FactInput[] = []
  for (const a of r.areas) {
    const ctx = (type: string) => ({ week, owner: a.owner.name, type, areaName: AREA_LABEL[a.area], src })
    const k = (s: string) => `${PIPELINE_FACT_PREFIX}${a.area.toLowerCase()}.${s}`
    out.push(fact(k("new"), a.area, `${AREA_LABEL[a.area]}: new pipeline candidates`, a.newCandidates, ctx("all")))
    for (const [t, c] of Object.entries(a.newByType)) {
      if (c.count === 0 && src.available) continue
      const label = t === "type-not-set" ? "type not set" : CANDIDATE_TYPE_LABEL[t as keyof typeof CANDIDATE_TYPE_LABEL]
      out.push(fact(k(`new.${t}`), a.area, `${AREA_LABEL[a.area]}: new candidates — ${label}`, c, ctx(t)))
    }
    for (const s of PIPELINE_STAGES) {
      const slug = s.toLowerCase().replace(/\s+/g, "-")
      out.push(fact(k(`moved.${slug}`), a.area, `${AREA_LABEL[a.area]}: moved to ${s}`, a.movements[s], ctx("all")))
    }
    out.push(fact(k("opportunities"), a.area, `${AREA_LABEL[a.area]}: opportunities found by crawl`, a.opportunitiesFound, ctx("all")))
    out.push(fact(k("hires-loaded"), a.area, `${AREA_LABEL[a.area]}: hires loaded to onboarding`, a.hiresLoaded, ctx("all")))
    out.push(fact(k("actions-overdue"), a.area, `${AREA_LABEL[a.area]}: owner actions past due`, a.overdue, ctx("all")))
  }
  out.push(
    fact(`${PIPELINE_FACT_PREFIX}unassigned.type-not-set`, "People", "Pipeline candidates with type not set", r.unassigned.newCandidates, {
      week,
      owner: FOLLOW_UP_OWNERS_NAMES,
      type: "type-not-set",
      areaName: "Pipeline (type not set)",
      src,
    }),
  )
  return out
}

export const isPipelineFact = (f: Fact) => f.key.startsWith(PIPELINE_FACT_PREFIX)

/** Numeric validation: each present pipeline fact equals the number of records it cites; missing facts carry no number. */
export function validatePipelineFacts(pack: FactPack): string[] {
  const errors: string[] = []
  for (const f of pack.facts.filter(isPipelineFact)) {
    if (f.missing) {
      if (f.actual !== null) errors.push(`${f.id} ${f.key}: missing but has a value`)
      continue
    }
    if (f.actual !== f.recordIds.length) errors.push(`${f.id} ${f.key}: ${f.actual} vs ${f.recordIds.length} cited records`)
    if (!f.note?.includes("owner ") || !f.note.includes("week commencing")) errors.push(`${f.id} ${f.key}: owner/week not cited`)
  }
  return errors
}

/** One human-readable line per fact, as Muse and the COO/CEO narrative would cite it. */
export function factLine(f: Fact): string {
  const value = f.missing ? "missing" : String(f.actual)
  const ids = f.recordIds.length ? ` [${f.recordIds.join(", ")}]` : ""
  return `${f.id} · ${f.label} = ${value} · ${f.period} · ${f.note ?? ""}${ids}`
}
