/**
 * Provider/model errors must never reach a user or a stored narrative. These
 * patterns catch the strings older code persisted (e.g. "AI analysis could not
 * be generated this week (...)") and raw gateway/provider messages.
 */
const ERROR_PATTERNS: RegExp[] = [
  /could not be generated/i,
  /\b(rate[-\s]?limit|quota|free[-\s]?tier|credits?|billing|insufficient[_\s]funds)\b/i,
  /\b(api[-\s]?key|unauthori[sz]ed|forbidden|authentication)\b/i,
  /\b(ai[-\s]?gateway|gateway error|provider error|model not found|no such model)\b/i,
  /\b(openai|anthropic|gpt-[\w.-]+|claude-[\w.-]+)\b/i,
  /\b(ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|socket hang up|AbortError|timed? ?out)\b/i,
  /\b(HTTP\s?)?(401|402|403|429|500|502|503|504)\b.*\b(error|status)\b/i,
  /\bstatus(Code)?\s*[:=]\s*\d{3}\b/i,
]

export function looksLikeProviderError(text: string | null | undefined): boolean {
  if (!text) return false
  return ERROR_PATTERNS.some((re) => re.test(text))
}

export const ANALYSIS_UNAVAILABLE = "Analysis unavailable."

/** Returns text safe to show, or null when it must be replaced by the deterministic summary. */
export function sanitizeStoredAiText(text: string | null | undefined): string | null {
  if (!text || !text.trim()) return null
  return looksLikeProviderError(text) ? null : text
}

export function newCorrelationId(now = Date.now(), rand = Math.random): string {
  return `muse-${now.toString(36)}-${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, "0")}`
}
