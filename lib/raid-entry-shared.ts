/**
 * The action register as a full RAID log (PR C, 29 Dec 2026). Pure and
 * client-safe: one definition of the four RAID entry types, of what counts as
 * an open RAID item, and of how a row is classified — shared by the save
 * paths, area logs, search, the leaders agenda and every count.
 *
 * An open RAID item is any open Risk, Assumption, Issue or Dependency (plus an
 * Action flagged as a risk, which has always sat on the risk register).
 */
import { ENTRY_TYPES, RAID_ENTRY_TYPES, type EntryType, type RaidEntryType } from "./access-types"

export { ENTRY_TYPES, RAID_ENTRY_TYPES, type EntryType, type RaidEntryType }

export const ENTRY_TYPE_PLURAL: Record<EntryType, string> = {
  Risk: "Risks",
  Assumption: "Assumptions",
  Issue: "Issues",
  Dependency: "Dependencies",
  Action: "Actions",
}

export const ENTRY_TYPE_BLURB: Record<EntryType, string> = {
  Risk: "Potential threats to watch",
  Assumption: "Things the plan relies on being true — review and test them",
  Issue: "Current problems to resolve",
  Dependency: "Work or people this area is waiting on",
  Action: "Tasks to complete",
}

/** Unknown or missing types save as a plain Action (the existing default). */
export function cleanEntryType(raw: unknown): EntryType {
  const t = String(raw ?? "").trim()
  return (ENTRY_TYPES as readonly string[]).includes(t) ? (t as EntryType) : "Action"
}

// Matches isOpenAction in lib/numbers-shared.ts: finished items and
// unaccepted AI proposals are not open.
const CLOSED = new Set(["closed", "done", "complete", "completed", "cancelled", "proposed"])

export const isOpenEntry = (status: string | null | undefined) => !CLOSED.has(String(status ?? "").trim().toLowerCase())

type EntryLike = { entryType?: string | null; isRisk?: boolean | null }

/** The RAID type a row counts as, or null for a plain action. */
export function raidKind(a: EntryLike): RaidEntryType | null {
  const t = a.entryType ?? "Action"
  if ((RAID_ENTRY_TYPES as readonly string[]).includes(t)) return t as RaidEntryType
  return a.isRisk ? "Risk" : null
}

export const isRaidEntry = (a: EntryLike) => raidKind(a) !== null

export type RaidCounts = Record<RaidEntryType, number> & { total: number }

/** Open RAID items by type; total = every open item of any of the four types. */
export function countOpenRaid(rows: (EntryLike & { status: string | null | undefined })[]): RaidCounts {
  const out: RaidCounts = { Risk: 0, Assumption: 0, Issue: 0, Dependency: 0, total: 0 }
  for (const r of rows) {
    if (!isOpenEntry(r.status)) continue
    const k = raidKind(r)
    if (!k) continue
    out[k]++
    out.total++
  }
  return out
}
