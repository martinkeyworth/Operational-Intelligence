// Stage 11 legacy-RAID reset rules. Pure and tested; used only by
// scripts/stage-11-raid-reset.ts. Nothing here touches a database.

import { createHash } from "node:crypto"

/** The legacy RAID lives in the `actions` table. Count verified read-only on 17 Dec 2026. */
export const EXPECTED_LEGACY_COUNT = 87
export const CONFIRM_PHRASE = "DELETE-87-LEGACY-RAID"

export type LegacyRow = { id: number; entry_type: string; status: string; title: string; updated_at: string }

export type Manifest = {
  table: "actions"
  count: number
  minId: number | null
  maxId: number | null
  byType: Record<string, number>
  byStatus: Record<string, number>
  /** sha256 over every row's id|type|status|title|updated_at, ordered by id. */
  checksum: string
}

export function buildManifest(rows: LegacyRow[]): Manifest {
  const sorted = [...rows].sort((a, b) => a.id - b.id)
  const byType: Record<string, number> = {}
  const byStatus: Record<string, number> = {}
  const h = createHash("sha256")
  for (const r of sorted) {
    byType[r.entry_type] = (byType[r.entry_type] ?? 0) + 1
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1
    h.update(`${r.id}|${r.entry_type}|${r.status}|${r.title}|${r.updated_at}\n`)
  }
  return {
    table: "actions",
    count: sorted.length,
    minId: sorted[0]?.id ?? null,
    maxId: sorted.at(-1)?.id ?? null,
    byType,
    byStatus,
    checksum: h.digest("hex"),
  }
}

export type ResetMode = "dry-run" | "apply"

export type ResetInput = {
  mode: ResetMode
  manifest: Manifest
  expected: number
  /** Required when the live count differs from `expected`; recorded in the audit entry. */
  explanation?: string | null
  /** Apply only: must equal CONFIRM_PHRASE. */
  confirm?: string | null
  /** Apply only: the checksum from the approved dry run, so exactly those rows are deleted. */
  expectChecksum?: string | null
  /** Apply only: an earlier reset already ran (audit entry exists). */
  alreadyReset: boolean
  vercelEnv?: string | null
  /** Other tables pointing at legacy rows (decisions.source_action_id). */
  dependents: number
}

export type ResetPlan =
  | { action: "abort"; reason: string; willDelete: 0 }
  | { action: "noop"; reason: string; willDelete: 0 }
  | { action: "report"; reason: string; willDelete: 0 }
  | { action: "delete"; reason: string; willDelete: number }

/**
 * Dry-run always reports and deletes nothing. Apply refuses unless every safety check
 * holds: not preview, confirmation phrase, matching checksum, count = expected (or an
 * explanation), and no dependent rows. A second apply after success is a no-op.
 */
export function planReset(i: ResetInput): ResetPlan {
  const countOk = i.manifest.count === i.expected
  const explained = !!i.explanation && i.explanation.trim().length >= 10
  if (i.mode === "dry-run") {
    if (!countOk && !explained)
      return { action: "abort", reason: `Live count ${i.manifest.count} differs from expected ${i.expected} and no explanation was given.`, willDelete: 0 }
    return { action: "report", reason: `Dry run: ${i.manifest.count} legacy RAID rows verified (expected ${i.expected}). Nothing deleted.`, willDelete: 0 }
  }
  if (i.vercelEnv === "preview") return { action: "abort", reason: "Refusing to run from a preview environment.", willDelete: 0 }
  if (i.alreadyReset && i.manifest.count === 0) return { action: "noop", reason: "Already reset: 0 legacy rows remain.", willDelete: 0 }
  if (i.alreadyReset) return { action: "abort", reason: `A reset already ran but ${i.manifest.count} legacy rows exist again. Investigate before deleting.`, willDelete: 0 }
  if (i.confirm !== CONFIRM_PHRASE) return { action: "abort", reason: `Set RAID_RESET_CONFIRM=${CONFIRM_PHRASE} to apply.`, willDelete: 0 }
  if (!countOk && !explained)
    return { action: "abort", reason: `Live count ${i.manifest.count} differs from expected ${i.expected} and no explanation was given.`, willDelete: 0 }
  if (!i.expectChecksum || i.expectChecksum !== i.manifest.checksum)
    return { action: "abort", reason: "Checksum doesn't match the approved dry run: the legacy rows changed since. Re-run the dry run.", willDelete: 0 }
  if (i.dependents > 0) return { action: "abort", reason: `${i.dependents} decision(s) still reference legacy rows.`, willDelete: 0 }
  return { action: "delete", reason: `Deleting ${i.manifest.count} legacy RAID rows (checksum ${i.manifest.checksum.slice(0, 12)}…).`, willDelete: i.manifest.count }
}

/** After delete: succeeds only if exactly the planned rows went and none remain. */
export function verifyReset(planned: number, deleted: number, remaining: number): { ok: boolean; reason: string } {
  if (remaining !== 0) return { ok: false, reason: `${remaining} legacy rows remain; rolling back.` }
  if (deleted !== planned) return { ok: false, reason: `Deleted ${deleted} but planned ${planned}; rolling back.` }
  return { ok: true, reason: `Deleted ${deleted}; 0 remain.` }
}
