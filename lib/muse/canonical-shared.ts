import { createHash } from "node:crypto"

/**
 * The ONE canonical JSON serialiser for Muse. The fact-pack hash (export and
 * submit both rebuild it with this), manifest signing, and submission
 * dedupe hashes all go through here, so they cannot drift apart.
 *
 * Rules:
 * - Object keys sorted by UTF-16 code unit (locale-independent), recursively.
 * - Object properties whose value is `undefined` are omitted (absent).
 *   `null` is kept and is distinct from absent. Array holes / `undefined`
 *   array items serialise as `null` (as JSON does) so positions are kept.
 * - Numbers: `-0` becomes `0`; NaN / ±Infinity become `null`.
 * - Strings are Unicode NFC-normalised.
 * - Date objects become their ISO-8601 UTC string; bigint becomes a string.
 * - No whitespace.
 * Array ORDER is preserved here; callers that need order independence sort
 * their arrays by a content key before serialising (see factPackContentHash).
 */
export function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === "number") return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : null
  if (typeof value === "string") return value.normalize("NFC")
  if (typeof value === "bigint") return value.toString()
  if (typeof value === "boolean") return value
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null
  if (Array.isArray(value)) return Array.from(value, (v) => canonicalize(v))
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(obj).sort(codeUnitCompare)) {
      if (obj[k] === undefined) continue
      out[k.normalize("NFC")] = canonicalize(obj[k])
    }
    return out
  }
  return null
}

export function canonicalJson(value: unknown): string {
  return serialize(canonicalize(value))
}

function serialize(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(serialize).join(",")}]`
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o)
      .sort(codeUnitCompare)
      .map((k) => `${JSON.stringify(k)}:${serialize(o[k])}`)
      .join(",")}}`
  }
  return JSON.stringify(v)
}

export function codeUnitCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex")
