import { z } from "zod"
import {
  factById,
  formatFactValue,
  quotableValues,
  roundTo,
  type Fact,
  type FactPack,
} from "@/lib/muse/fact-pack-shared"

export type NarrativeKind = "coo" | "ceo"

export const claimSchema = z.object({
  text: z.string().min(1).max(400).describe("One factual sentence. Quote numbers exactly as they appear in the cited facts."),
  factIds: z.array(z.string().regex(/^F\d{3}$/)).min(1).max(6).describe("IDs of the facts that support this sentence, e.g. F003."),
})

export const proposedActionSchema = z.object({
  title: z.string().min(3).max(120),
  owner: z.string().min(1).describe("Must be one of the listed current owners, verbatim."),
  baselineFactId: z.string().regex(/^F\d{3}$/).describe("The fact this action is meant to move, as it stands now."),
  successMetricFactId: z.string().regex(/^F\d{3}$/).describe("The fact that will show whether it worked."),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reviewDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effort: z.enum(["S", "M", "L"]),
  expectedImpact: z.string().min(3).max(240),
  factIds: z.array(z.string().regex(/^F\d{3}$/)).min(1).max(6),
})

export const narrativeSchema = z.object({
  headline: claimSchema,
  hardFacts: z.array(claimSchema).min(1).max(8),
  drivers: z.array(claimSchema).max(6),
  contradictions: z.array(claimSchema).max(4),
  unknowns: z.array(claimSchema).max(6),
  decisions: z.array(claimSchema).max(4),
  actions: z.array(proposedActionSchema).max(5),
})

export type Claim = z.infer<typeof claimSchema>
export type ProposedAction = z.infer<typeof proposedActionSchema>
export type Narrative = z.infer<typeof narrativeSchema>

export type ValidationContext = {
  pack: FactPack
  owners: string[]
  todayISO: string
  /** Furthest a due or review date may sit from today. */
  maxHorizonDays?: number
}

export type ValidationError = { path: string; code: "unknown-fact" | "invented-number" | "bad-owner" | "bad-date" | "missing-baseline"; detail: string }

// Numbers that are part of the vocabulary rather than claims about the data.
const ALLOWED_PHRASES = [
  /\bF\d{3}\b/g,
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b20[2-3]\d\b/g,
  /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/gi,
  /\bQ[1-4]\b/g,
  /\bnext\s+7\s+days\b/gi,
  /\b(?:4|four)[-\s]weeks?\b/gi,
  /\bweek[-\s]on[-\s]week\b/gi,
  /\b1-2-1s?\b/gi,
]

type NumericToken = { raw: string; value: number; decimals: number; scale: number }

export function extractNumbers(text: string): NumericToken[] {
  let t = text
  for (const re of ALLOWED_PHRASES) t = t.replace(re, " ")
  const out: NumericToken[] = []
  const re = /(-?)£?\s?(\d[\d,]*)(?:\.(\d+))?\s?(k|m|bn)?\b/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(t))) {
    const whole = m[2].replace(/,/g, "")
    const frac = m[3] ?? ""
    const scaleWord = (m[4] ?? "").toLowerCase()
    const scale = scaleWord === "k" ? 1_000 : scaleWord === "m" ? 1_000_000 : scaleWord === "bn" ? 1_000_000_000 : 1
    const value = Number(`${whole}${frac ? "." + frac : ""}`) * (m[1] === "-" ? -1 : 1)
    if (!Number.isFinite(value)) continue
    out.push({ raw: m[0].trim(), value, decimals: frac.length, scale })
  }
  return out
}

/** A quoted number is valid if some cited fact value rounds to it at the token's own precision. */
export function numberMatches(token: NumericToken, allowed: number[]): boolean {
  const target = Math.abs(token.value)
  return allowed.some((q) => {
    const scaled = Math.abs(q) / token.scale
    if (roundTo(scaled, token.decimals) === target) return true
    // "£1,234" may quote 1234.4 (whole-pound rounding) — covered above; also accept truncation for counts like "12 of 13".
    return false
  })
}

function allowedFor(pack: FactPack, ids: string[]): number[] {
  const vals: number[] = []
  for (const id of ids) {
    const f = factById(pack, id)
    if (f) vals.push(...quotableValues(f))
  }
  return vals
}

export function checkClaim(path: string, claim: { text: string; factIds: string[] }, ctx: ValidationContext, errors: ValidationError[]) {
  const unknown = claim.factIds.filter((id) => !factById(ctx.pack, id))
  for (const id of unknown) errors.push({ path, code: "unknown-fact", detail: id })
  const allowed = allowedFor(ctx.pack, claim.factIds)
  for (const tok of extractNumbers(claim.text)) {
    if (!numberMatches(tok, allowed)) errors.push({ path, code: "invented-number", detail: tok.raw })
  }
}

const isIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000)

export function validateNarrative(n: Narrative, ctx: ValidationContext): ValidationError[] {
  const errors: ValidationError[] = []

  checkClaim("headline", n.headline, ctx, errors)
  for (const [section, list] of [
    ["hardFacts", n.hardFacts],
    ["drivers", n.drivers],
    ["contradictions", n.contradictions],
    ["unknowns", n.unknowns],
    ["decisions", n.decisions],
  ] as const) {
    list.forEach((c, i) => checkClaim(`${section}[${i}]`, c, ctx, errors))
  }

  errors.push(...validateActions(n.actions, ctx, "actions"))
  return errors
}


/** Validates proposed actions on their own (also used by the Muse intake "actions" submissions). */
export function validateActions(actions: ProposedAction[], ctx: ValidationContext, prefix = "actions"): ValidationError[] {
  const errors: ValidationError[] = []
  const horizon = ctx.maxHorizonDays ?? 120
  const owners = new Set(ctx.owners.map((o) => o.trim().toLowerCase()))
  actions.forEach((a, i) => {
    const p = `${prefix}[${i}]`
    const cited = [...a.factIds, a.baselineFactId, a.successMetricFactId]
    checkClaim(`${p}.title`, { text: a.title, factIds: cited }, ctx, errors)
    checkClaim(`${p}.expectedImpact`, { text: a.expectedImpact, factIds: cited }, ctx, errors)
    const baseline = factById(ctx.pack, a.baselineFactId)
    if (!baseline) errors.push({ path: `${p}.baselineFactId`, code: "unknown-fact", detail: a.baselineFactId })
    else if (baseline.missing) errors.push({ path: `${p}.baselineFactId`, code: "missing-baseline", detail: a.baselineFactId })
    if (!factById(ctx.pack, a.successMetricFactId)) errors.push({ path: `${p}.successMetricFactId`, code: "unknown-fact", detail: a.successMetricFactId })
    if (!owners.has(a.owner.trim().toLowerCase())) errors.push({ path: `${p}.owner`, code: "bad-owner", detail: a.owner })
    if (!isIso(a.dueDate) || daysBetween(ctx.todayISO, a.dueDate) < 0 || daysBetween(ctx.todayISO, a.dueDate) > horizon)
      errors.push({ path: `${p}.dueDate`, code: "bad-date", detail: a.dueDate })
    if (!isIso(a.reviewDate) || (isIso(a.dueDate) && daysBetween(a.dueDate, a.reviewDate) < 0) || daysBetween(ctx.todayISO, a.reviewDate) > horizon)
      errors.push({ path: `${p}.reviewDate`, code: "bad-date", detail: a.reviewDate })
  })
  return errors
}

// ---------------------------------------------------------------------------
// Deterministic fallback — built from the same fact pack, no model involved.
// ---------------------------------------------------------------------------

const fmt = (f: Fact, v: number | null) => formatFactValue(v, f.unit)

export function describeFact(f: Fact): string {
  if (f.missing) return `${f.label}: insufficient data (${f.source}).`
  const parts = [`${f.label}: ${fmt(f, f.actual)}`]
  if (f.target !== null) parts.push(`against a target of ${fmt(f, f.target)}`)
  if (f.variance !== null) {
    const dir = f.status === "ahead" ? "ahead" : f.status === "behind" ? "behind" : "level"
    parts.push(`${fmt(f, Math.abs(f.variance))} ${dir}`)
  }
  if (f.wowPct !== null) parts.push(`${roundTo(Math.abs(f.wowPct), 1)}% ${f.wowPct >= 0 ? "up" : "down"} on the prior week`)
  return parts.join(", ") + "."
}

const COO_AREAS = new Set(["Revenue", "Capacity", "Operations", "People", "Training"])
const CEO_AREAS = new Set(["Plan", "Revenue", "Marketing", "Customer"])

function severity(f: Fact): number {
  if (f.variancePct === null) return 0
  const signed = f.better === "up" ? f.variancePct : -f.variancePct
  return signed
}

export function fallbackNarrative(pack: FactPack, kind: NarrativeKind): Narrative {
  const areas = kind === "coo" ? COO_AREAS : CEO_AREAS
  const relevant = pack.facts.filter((f) => areas.has(f.area))
  const present = relevant.filter((f) => !f.missing)
  const group = present.filter((f) => f.scope.kind === "group")
  const headlineFact = group.find((f) => f.key === (kind === "coo" ? "group.revenue" : "plan.chair.annualised")) ?? group[0] ?? present[0]

  const behind = present.filter((f) => f.status === "behind").sort((a, b) => severity(a) - severity(b))
  const ahead = present.filter((f) => f.status === "ahead").sort((a, b) => severity(b) - severity(a))
  const missing = relevant.filter((f) => f.missing)

  const claim = (f: Fact): Claim => ({ text: describeFact(f), factIds: [f.id] })
  const headline: Claim = headlineFact
    ? claim(headlineFact)
    : { text: "Insufficient data to summarise this week.", factIds: [pack.facts[0]?.id ?? "F001"] }

  const hard = [...group.slice(0, 4), ...behind.filter((f) => f.scope.kind !== "group").slice(0, 3)]
  const hardFacts = (hard.length ? hard : present.slice(0, 1)).map(claim)
  if (hardFacts.length === 0) hardFacts.push(headline)

  return {
    headline,
    hardFacts,
    drivers: [...behind.slice(0, 3), ...ahead.slice(0, 2)].map(claim),
    contradictions: pack.bridges
      .filter((b) => b.reconciles === false && b.total.factId)
      .map((b) => ({ text: `${b.label} components do not sum to the reported total.`, factIds: [b.total.factId!] })),
    unknowns: missing.slice(0, 6).map(claim),
    decisions: behind.slice(0, 2).map((f) => ({ text: `Decide the response to ${f.label}, ${fmt(f, Math.abs(f.variance ?? 0))} behind target.`, factIds: [f.id] })),
    actions: [],
  }
}
