import { canonicalJson, codeUnitCompare, sha256Hex } from "./canonical-shared"

/**
 * Deterministic Muse fact pack. All arithmetic (variance, trend, bridges)
 * happens here in code; the model only ever reads these values and cites them
 * by ID. Missing inputs stay explicitly missing — never 0, 100% or "on track".
 */

/**
 * 1.1.0: content hash v2 (shared canonicaliser, order-independent, `asOf`
 * excluded) and deterministic fact IDs. 1.0.0 hashed the load time, so a
 * 1.0.0 pack could never match a rebuild; such exports are refused with an
 * explicit "export again" message rather than a generic mismatch.
 */
export const FACT_PACK_VERSION = "muse-facts/1.1.0"
export const FACT_PACK_HASH_SCHEME = "muse-facthash/2"
export const LEGACY_FACT_PACK_VERSIONS: readonly string[] = ["muse-facts/1.0.0"]

export type FactUnit = "GBP" | "pct" | "count" | "rating" | "ratio"
export type FactScope = { kind: "group" | "shop" | "barber"; id?: string; name?: string }
export type FactFreshness = "live" | "fresh" | "manual" | "stale" | "missing"
export type FactArea =
  | "Revenue"
  | "Capacity"
  | "People"
  | "Training"
  | "Marketing"
  | "Customer"
  | "Operations"
  | "Plan"

export type FactInput = {
  key: string
  area: FactArea
  scope: FactScope
  label: string
  unit: FactUnit
  actual: number | null
  target?: number | null
  previous?: number | null
  /** Up to four prior periods, oldest first; nulls are gaps. */
  trailing?: (number | null)[] | null
  better?: "up" | "down"
  period: string
  source: string
  recordIds?: string[]
  asOf?: string | null
  freshness?: FactFreshness
  sampleSize?: number | null
  note?: string | null
}

export type Fact = {
  id: string
  key: string
  area: FactArea
  scope: FactScope
  label: string
  unit: FactUnit
  actual: number | null
  target: number | null
  variance: number | null
  variancePct: number | null
  previous: number | null
  wowDelta: number | null
  wowPct: number | null
  trend4Avg: number | null
  trend4Delta: number | null
  trendPoints: number
  better: "up" | "down"
  period: string
  source: string
  recordIds: string[]
  asOf: string | null
  freshness: FactFreshness
  sampleSize: number | null
  missing: boolean
  stale: boolean
  /** Human-readable status that never implies a colour band. */
  status: "insufficient-data" | "ahead" | "behind" | "on-target" | "no-target"
  note: string | null
}

export type Bridge = {
  id: string
  label: string
  /** Each step cites the fact it came from. */
  steps: { label: string; factId: string | null; value: number | null }[]
  total: { factId: string | null; value: number | null }
  reconciles: boolean | null
  note: string
}

export type FactPack = {
  version: string
  hash: string
  weekEnding: string
  generatedAt: string
  facts: Fact[]
  bridges: Bridge[]
  coverage: { total: number; present: number; missing: number; stale: number }
}

const DECIMALS: Record<FactUnit, number> = { GBP: 2, pct: 1, count: 0, rating: 2, ratio: 3 }

export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals
  return Math.round((value + Number.EPSILON * Math.sign(value)) * f) / f
}

const r = (v: number | null, unit: FactUnit) => (v === null || !Number.isFinite(v) ? null : roundTo(v, DECIMALS[unit]))
const pctOf = (num: number, den: number) => (den === 0 ? null : roundTo((num / den) * 100, 1))
const num = (v: number | null | undefined) => (v === undefined || v === null || !Number.isFinite(v) ? null : v)

export function factId(index: number): string {
  return `F${String(index + 1).padStart(3, "0")}`
}

function buildFact(input: FactInput, index: number): Fact {
  const unit = input.unit
  const actual = r(num(input.actual), unit)
  const missing = actual === null || input.freshness === "missing"
  const target = r(num(input.target), unit)
  const previous = r(num(input.previous), unit)
  const better = input.better ?? "up"

  const variance = !missing && target !== null ? r(actual! - target, unit) : null
  const variancePct = !missing && target !== null && target !== 0 ? pctOf(actual! - target, Math.abs(target)) : null
  const wowDelta = !missing && previous !== null ? r(actual! - previous, unit) : null
  const wowPct = !missing && previous !== null && previous !== 0 ? pctOf(actual! - previous, Math.abs(previous)) : null

  const trail = (input.trailing ?? []).map(num).filter((v): v is number => v !== null).slice(-4)
  const trend4Avg = !missing && trail.length > 0 ? r(trail.reduce((a, b) => a + b, 0) / trail.length, unit) : null
  const trend4Delta = trend4Avg !== null ? r(actual! - trend4Avg, unit) : null

  let status: Fact["status"] = "no-target"
  if (missing) status = "insufficient-data"
  else if (variance !== null) {
    const signed = better === "up" ? variance : -variance
    status = signed > 0 ? "ahead" : signed < 0 ? "behind" : "on-target"
  }

  const freshness: FactFreshness = missing ? "missing" : (input.freshness ?? "fresh")

  return {
    id: factId(index),
    key: input.key,
    area: input.area,
    scope: input.scope,
    label: input.label,
    unit,
    actual: missing ? null : actual,
    target,
    variance,
    variancePct,
    previous,
    wowDelta,
    wowPct,
    trend4Avg,
    trend4Delta,
    trendPoints: trail.length,
    better,
    period: input.period,
    source: input.source,
    recordIds: [...(input.recordIds ?? [])].sort(),
    asOf: input.asOf ?? null,
    freshness,
    sampleSize: num(input.sampleSize ?? null),
    missing,
    stale: freshness === "stale",
    status,
    note: input.note ?? null,
  }
}

export type BridgeSpec = { id: string; label: string; stepKeys: { label: string; key: string }[]; totalKey: string; note?: string }

function buildBridge(spec: BridgeSpec, byKey: Map<string, Fact>): Bridge {
  const steps = spec.stepKeys.map((s) => {
    const f = byKey.get(s.key)
    return { label: s.label, factId: f?.id ?? null, value: f && !f.missing ? f.actual : null }
  })
  const totalFact = byKey.get(spec.totalKey)
  const total = { factId: totalFact?.id ?? null, value: totalFact && !totalFact.missing ? totalFact.actual : null }
  const allPresent = steps.every((s) => s.value !== null) && total.value !== null
  const reconciles = allPresent ? roundTo(steps.reduce((a, s) => a + (s.value ?? 0), 0), 2) === roundTo(total.value!, 2) : null
  return {
    id: spec.id,
    label: spec.label,
    steps,
    total,
    reconciles,
    note: spec.note ?? (allPresent ? "" : "Insufficient data: one or more components are missing."),
  }
}

const AREA_ORDER: FactArea[] = ["Revenue", "Capacity", "People", "Training", "Marketing", "Customer", "Operations", "Plan"]

/**
 * Deterministic fact order: area (fixed list above), then fact key by code
 * unit. Fact IDs (F001…) are assigned in THIS order, so the same set of facts
 * always gets the same IDs no matter what order the loaders returned rows in.
 */
function compareInputs(a: FactInput, b: FactInput): number {
  const ar = AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area)
  return ar !== 0 ? ar : codeUnitCompare(a.key, b.key)
}

/**
 * Fields left OUT of the fact-pack content hash, and why:
 * - `asOf`: the time the loader computed the value. Internal feeds stamp it
 *   with the load time, so it changes on every rebuild even when nothing
 *   changed. Real staleness is still covered by `freshness`/`stale`, which
 *   ARE hashed.
 * Pack-level `generatedAt` and `coverage` are not hashed either: the first is
 * export metadata and the second is derived from the hashed facts.
 *
 * Everything else on a fact IS hashed: id, key, area, scope, label, unit,
 * actual, target, variance, variancePct, previous, wowDelta, wowPct,
 * trend4Avg, trend4Delta, trendPoints, better, period, source, recordIds
 * (already sorted), freshness, sampleSize, missing, stale, status, note.
 * Bridges are hashed in full (id, label, steps in their meaningful order,
 * total, reconciles, note).
 */
export const FACT_HASH_EXCLUDED_FIELDS = ["asOf"] as const

/**
 * Content hash shared by export and submit (both rebuild the pack and call
 * this). Facts are sorted by key and bridges by id, so array order never
 * matters; a top-level `undefined` field hashes the same as `null`.
 */
export function factPackContentHash(p: { weekEnding: string; facts: Fact[]; bridges: Bridge[] }): string {
  const facts = [...p.facts]
    .sort((a, b) => codeUnitCompare(a.key, b.key))
    .map((f) => {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(f)) {
        if ((FACT_HASH_EXCLUDED_FIELDS as readonly string[]).includes(k)) continue
        out[k] = k === "recordIds" && Array.isArray(v) ? [...v].sort(codeUnitCompare) : (v ?? null)
      }
      return out
    })
  const bridges = [...p.bridges].sort((a, b) => codeUnitCompare(a.id, b.id))
  return sha256Hex(canonicalJson({ v: FACT_PACK_HASH_SCHEME, w: p.weekEnding, facts, bridges })).slice(0, 16)
}

export function buildFactPack(
  inputs: FactInput[],
  opts: { weekEnding: string; generatedAt: string; bridges?: BridgeSpec[] },
): FactPack {
  const seen = new Set<string>()
  const unique = inputs.filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true)))
  const facts = [...unique].sort(compareInputs).map(buildFact)
  const byKey = new Map(facts.map((f) => [f.key, f]))
  const bridges = (opts.bridges ?? []).map((b) => buildBridge(b, byKey))
  const hash = factPackContentHash({ weekEnding: opts.weekEnding, facts, bridges })
  return {
    version: FACT_PACK_VERSION,
    hash,
    weekEnding: opts.weekEnding,
    generatedAt: opts.generatedAt,
    facts,
    bridges,
    coverage: {
      total: facts.length,
      present: facts.filter((f) => !f.missing).length,
      missing: facts.filter((f) => f.missing).length,
      stale: facts.filter((f) => f.stale).length,
    },
  }
}

export const factById = (pack: FactPack, id: string) => pack.facts.find((f) => f.id === id)
export const factByKey = (pack: FactPack, key: string) => pack.facts.find((f) => f.key === key)

/** The numbers a narrative may quote when it cites this fact. */
export function quotableValues(f: Fact): number[] {
  const vals = [f.actual, f.target, f.variance, f.variancePct, f.previous, f.wowDelta, f.wowPct, f.trend4Avg, f.trend4Delta, f.sampleSize]
  const out: number[] = []
  for (const v of vals) if (v !== null && Number.isFinite(v)) out.push(v, Math.abs(v))
  return out
}

export function formatFactValue(v: number | null, unit: FactUnit): string {
  if (v === null) return "insufficient data"
  if (unit === "GBP") return `£${v.toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
  if (unit === "pct") return `${roundTo(v, 1)}%`
  if (unit === "rating") return roundTo(v, 2).toString()
  if (unit === "ratio") return roundTo(v, 3).toString()
  return Math.round(v).toLocaleString("en-GB")
}

/** Compact, model-facing projection: no internal flags the model could misread. */
export function packForModel(pack: FactPack) {
  return {
    version: pack.version,
    hash: pack.hash,
    weekEnding: pack.weekEnding,
    facts: pack.facts.map((f) => ({
      id: f.id,
      area: f.area,
      scope: f.scope.kind === "group" ? "group" : `${f.scope.kind}:${f.scope.name ?? f.scope.id}`,
      label: f.label,
      unit: f.unit,
      actual: f.actual,
      target: f.target,
      variance: f.variance,
      variancePct: f.variancePct,
      previous: f.previous,
      wowDelta: f.wowDelta,
      wowPct: f.wowPct,
      trend4Avg: f.trend4Avg,
      status: f.status,
      freshness: f.freshness,
      sampleSize: f.sampleSize,
      source: f.source,
      note: f.note,
    })),
    bridges: pack.bridges,
  }
}
