/**
 * Pure helpers for the schema migration ledger: a deterministic schema
 * fingerprint, a code-vs-live table inventory, and a plan that says which
 * registered migrations are pending, applied, or checksum-mismatched.
 */

export type ColumnShape = { table: string; column: string; type: string; nullable?: boolean }

/** 32-bit FNV-1a, hex. Deterministic and dependency-free (not a security hash). */
export function fnv1a(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}

/** Order-independent fingerprint of a schema's tables and columns. */
export function schemaFingerprint(cols: ColumnShape[]): { tables: number; columns: number; hash: string } {
  const lines = cols
    .map((c) => `${c.table}.${c.column}:${c.type}${c.nullable === false ? "!" : ""}`)
    .sort()
  const tables = new Set(cols.map((c) => c.table)).size
  return { tables, columns: cols.length, hash: fnv1a(lines.join("\n")) }
}

export type InventoryDiff = { both: string[]; liveOnly: string[]; codeOnly: string[] }

/** liveOnly = tables that exist in the database but have no Drizzle definition. */
export function diffInventory(liveTables: string[], codeTables: string[]): InventoryDiff {
  const live = new Set(liveTables)
  const code = new Set(codeTables)
  return {
    both: [...live].filter((t) => code.has(t)).sort(),
    liveOnly: [...live].filter((t) => !code.has(t)).sort(),
    codeOnly: [...code].filter((t) => !live.has(t)).sort(),
  }
}

export type MigrationEntry = { id: string; file: string; checksum: string; description: string }
export type AppliedMigration = { id: string; checksum: string }

export type MigrationPlan = {
  ledgerPresent: boolean
  applied: string[]
  pending: string[]
  checksumMismatch: string[]
  unknownApplied: string[]
}

export function planMigrations(
  registry: MigrationEntry[],
  applied: AppliedMigration[] | null,
): MigrationPlan {
  if (applied === null) {
    return { ledgerPresent: false, applied: [], pending: registry.map((m) => m.id), checksumMismatch: [], unknownApplied: [] }
  }
  const byId = new Map(applied.map((a) => [a.id, a.checksum]))
  const known = new Set(registry.map((m) => m.id))
  const plan: MigrationPlan = { ledgerPresent: true, applied: [], pending: [], checksumMismatch: [], unknownApplied: [] }
  for (const m of registry) {
    const got = byId.get(m.id)
    if (got === undefined) plan.pending.push(m.id)
    else if (got !== m.checksum) plan.checksumMismatch.push(m.id)
    else plan.applied.push(m.id)
  }
  plan.unknownApplied = applied.map((a) => a.id).filter((id) => !known.has(id))
  return plan
}

/** Migrations the ledger tracks from Stage C onward. Earlier scripts are baselined, not re-run. */
export const MIGRATION_REGISTRY: MigrationEntry[] = [
  {
    id: "stage-c-ledgers",
    file: "scripts/stage-c-ledgers.sql",
    checksum: "stage-c-ledgers/1",
    description: "Schema migration ledger, cron run ledger, payslip Blob pointer column",
  },
]

/** Statements a ledger migration must never contain. */
const DESTRUCTIVE = /\b(drop\s+(table|column|schema|index)|truncate|delete\s+from|alter\s+table\s+\S+\s+drop|update\s+\S+\s+set)\b/i

export function sqlSafetyIssues(sqlText: string): string[] {
  const issues: string[] = []
  const stripped = sqlText.replace(/--.*$/gm, "")
  if (DESTRUCTIVE.test(stripped)) issues.push("contains a destructive statement")
  for (const m of stripped.matchAll(/\bcreate\s+(unique\s+)?(table|index)\s+(?!if\s+not\s+exists)/gi)) {
    issues.push(`non-idempotent: ${m[0].trim()}`)
  }
  for (const m of stripped.matchAll(/\badd\s+column\s+(?!if\s+not\s+exists)/gi)) {
    issues.push(`non-idempotent: ${m[0].trim()}`)
  }
  if (/\binsert\s+into\b/i.test(stripped) && !/on\s+conflict/i.test(stripped)) issues.push("insert without on conflict")
  return issues
}
