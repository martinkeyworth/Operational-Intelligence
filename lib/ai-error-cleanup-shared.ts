import { looksLikeProviderError } from "@/lib/muse/sanitize-shared"

/**
 * Dry-run plan for old AI provider error strings stored in
 * weekly_reports.ai_analysis. Nothing is written: display surfaces already
 * suppress them via sanitizeStoredAiText. Clearing the stored text needs
 * Martin's approval.
 */
export type StoredAnalysis = { weekEnding: string; aiAnalysis: string | null }

export function planAiErrorCleanup(rows: StoredAnalysis[]) {
  const withText = rows.filter((r) => r.aiAnalysis && r.aiAnalysis.trim())
  const errorWeeks = withText.filter((r) => looksLikeProviderError(r.aiAnalysis)).map((r) => r.weekEnding).sort()
  return {
    mode: "dry-run" as const,
    total: rows.length,
    withText: withText.length,
    errorRows: errorWeeks.length,
    cleanRows: withText.length - errorWeeks.length,
    errorWeeks,
    proposedChange: "set ai_analysis = null for the listed weeks (needs approval; not run)",
  }
}
