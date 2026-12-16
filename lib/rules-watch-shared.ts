// Item 4: external rules watcher. Pure, client-safe, tested.
// Parses GOV.UK Content API pages into structured values and turns differences
// into PROPOSALS. Nothing here applies a rule or changes pay.

export type RuleKind = "nmw" | "ssp" | "holiday" | "statutory"
export type RuleValues = Record<string, number | string>

export type ParsedRule = { values: RuleValues; effectiveFrom: string | null } | null

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&pound;/g, "£")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
}

/** GOV.UK Content API JSON -> visible text of the page body (all parts). */
export function contentApiText(json: unknown): string {
  const d = (json ?? {}) as { details?: { body?: string; parts?: { body?: string }[] } }
  const bodies = [d.details?.body ?? "", ...(d.details?.parts ?? []).map((p) => p.body ?? "")]
  return htmlToText(bodies.join(" "))
}

const MONTHS: Record<string, string> = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
}
export function parseUkDate(s: string): string | null {
  const m = /(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/i.exec(s)
  if (!m) return null
  return `${m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`
}

const NMW_BANDS: [string, RegExp][] = [
  ["21plus", /21 and over\D{0,40}?£\s?(\d+\.\d{2})/i],
  ["18to20", /18 to 20\D{0,40}?£\s?(\d+\.\d{2})/i],
  ["under18", /under 18\D{0,40}?£\s?(\d+\.\d{2})/i],
  ["apprentice", /apprentice\D{0,40}?£\s?(\d+\.\d{2})/i],
]

export function parseRule(kind: RuleKind, text: string): ParsedRule {
  if (kind === "nmw") {
    const values: RuleValues = {}
    for (const [band, re] of NMW_BANDS) {
      const m = re.exec(text)
      if (m) values[band] = Number(m[1])
    }
    if (Object.keys(values).length < 4) return null
    const eff = /from\s+(\d{1,2}\s+\w+\s+\d{4})/i.exec(text)
    return { values, effectiveFrom: eff ? parseUkDate(eff[1]) : null }
  }
  if (kind === "ssp") {
    const m = /£\s?(\d+\.\d{2})\s+(?:a|per)\s+week/i.exec(text)
    if (!m) return null
    const values: RuleValues = { weeklyRate: Number(m[1]) }
    const pct = /(\d{2})%\s+of\s+(?:your|their|the employee'?s?)?\s*average weekly earnings/i.exec(text)
    if (pct) values.awePercent = Number(pct[1])
    const eff = /from\s+(\d{1,2}\s+\w+\s+\d{4})/i.exec(text)
    return { values, effectiveFrom: eff ? parseUkDate(eff[1]) : null }
  }
  if (kind === "holiday") {
    const w = /(\d+(?:\.\d+)?)\s+weeks'?\s+(?:of\s+)?paid holiday/i.exec(text)
    const d = /(\d+)\s+days/i.exec(text)
    if (!w) return null
    const values: RuleValues = { weeks: Number(w[1]) }
    if (d) values.capDays = Number(d[1])
    return { values, effectiveFrom: null }
  }
  const m = /£\s?(\d+\.\d{2})\s+(?:a|per)\s+week/i.exec(text)
  if (!m) return null
  return { values: { smpWeeklyRate: Number(m[1]) }, effectiveFrom: null }
}

export function diffValues(oldV: RuleValues | null, newV: RuleValues): { key: string; old: number | string | null; new: number | string }[] {
  return Object.entries(newV)
    .filter(([k, v]) => !oldV || oldV[k] !== v)
    .map(([k, v]) => ({ key: k, old: oldV?.[k] ?? null, new: v }))
}

export function stableHash(input: string): string {
  // FNV-1a 32-bit: a deterministic dedupe key, not a security hash.
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, "0")
}

export type ProposalDraft = {
  ruleKind: RuleKind
  effectiveFrom: string | null
  oldValues: RuleValues | null
  newValues: RuleValues
  impactSummary: string
  contentHash: string
}

const LABELS: Record<string, string> = {
  "21plus": "NMW 21 and over", "18to20": "NMW 18-20", under18: "NMW under 18", apprentice: "NMW apprentice",
  weeklyRate: "SSP weekly rate", awePercent: "SSP % of AWE", weeks: "Holiday weeks", capDays: "Holiday cap (days)",
  smpWeeklyRate: "SMP weekly rate",
}

/** A proposal only when GOV.UK says something different from the rules we hold. */
export function buildProposal(kind: RuleKind, parsed: ParsedRule, current: RuleValues | null): ProposalDraft | null {
  if (!parsed) return null
  const changes = diffValues(current, parsed.values)
  if (changes.length === 0) return null
  const lines = changes.map((c) => `${LABELS[c.key] ?? c.key}: ${c.old ?? "not held"} -> ${c.new}`)
  const impact =
    kind === "nmw" ? "Minimum-wage checks would use the new hourly rates from the effective date. No pay is changed automatically."
      : kind === "ssp" ? "SSP calculations would use the new weekly rate from the effective date. No pay is changed automatically."
        : kind === "holiday" ? "Holiday entitlement policy would need HR review. Nothing is changed automatically."
          : "Statutory payment rate changed. Recorded for HR; no app calculation uses it yet."
  return {
    ruleKind: kind,
    effectiveFrom: parsed.effectiveFrom,
    oldValues: current,
    newValues: parsed.values,
    impactSummary: `${lines.join("; ")}. ${impact}`,
    contentHash: stableHash(JSON.stringify({ kind, v: parsed.values, e: parsed.effectiveFrom })),
  }
}

/** Approval rules: proposals never apply themselves; HR decides; rejection needs a reason. */
export function decisionBlock(input: {
  status: string
  isHr: boolean
  decision: "approve" | "reject"
  note: string
  effectiveFrom: string | null
}): string | null {
  if (!input.isHr) return "Only HR (Martin, Cosmin or Luke) can decide rule changes."
  if (input.status !== "proposed") return "This proposal has already been decided."
  if (input.decision === "reject" && input.note.trim().length < 5) return "Give a reason for rejecting (at least 5 characters)."
  if (input.decision === "approve" && !input.effectiveFrom) return "Set the effective date before approving."
  return null
}
