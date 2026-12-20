import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { z } from "zod"
import { factById, packForModel, type FactPack } from "@/lib/muse/fact-pack-shared"
import {
  checkClaim,
  fallbackNarrative,
  validateActions,
  validateNarrative,
  type Claim,
  type Narrative,
  type ProposedAction,
  type ValidationError as NarrativeError,
} from "@/lib/muse/narrative-shared"
import { findDuplicate, socialFunnel, type OpenItem } from "@/lib/muse/loop-shared"
import { PROMPT_VERSION } from "@/lib/muse/prompts-shared"

/**
 * Muse intake: the app exports a signed fact pack, an external Muse writes
 * cited narratives/actions, and a leader submits them back. Everything here is
 * pure (node:crypto + zod) so the whole flow is unit-tested. No AI calls.
 */

export const INTAKE_SCHEMA_VERSION = "muse-intake/1.0.0"
export const SUBMISSION_TYPES = ["coo", "ceo", "actions", "raid", "social"] as const
export type SubmissionType = (typeof SUBMISSION_TYPES)[number]
export type IntakeRole = "ceo" | "coo" | "leadership"

export const ROLE_TYPES: Record<IntakeRole, SubmissionType[]> = {
  ceo: ["ceo", "actions", "raid", "social"],
  coo: ["coo", "actions", "raid", "social"],
  leadership: ["actions", "raid", "social"],
}

export const MANIFEST_TTL_MS = 7 * 24 * 3600_000
export const TOKEN_TTL_MS = 2 * 3600_000
export const MAX_BODY_BYTES = 64 * 1024
export const MAX_CLOCK_SKEW_MS = 5 * 60_000
export const MAX_TOKEN_ATTEMPTS = 5
export const HORIZON_DAYS = 60
export const MIN_SECRET_LENGTH = 32
export const DISABLED_MESSAGE = "Muse intake is not enabled in this environment."

// ---------------------------------------------------------------------------
// Canonical JSON + manifest signing
// ---------------------------------------------------------------------------

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(",")}}`
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex")

export type Manifest = {
  schemaVersion: string
  promptVersion: string
  factPackVersion: string
  factPackHash: string
  weekEnding: string
  generatedAt: string
  expiresAt: string
  issuer: { userId: string; role: IntakeRole }
  nonce: string
  allowedTypes: SubmissionType[]
}

export function signManifest(secret: string, m: Manifest): string {
  return createHmac("sha256", secret).update(`muse-manifest/v1\n${canonicalJson(m)}`).digest("base64url")
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function buildManifest(input: {
  pack: FactPack
  issuer: { userId: string; role: IntakeRole }
  nowMs: number
  nonce?: string
}): Manifest {
  return {
    schemaVersion: INTAKE_SCHEMA_VERSION,
    promptVersion: PROMPT_VERSION,
    factPackVersion: input.pack.version,
    factPackHash: input.pack.hash,
    weekEnding: input.pack.weekEnding,
    generatedAt: new Date(input.nowMs).toISOString(),
    expiresAt: new Date(input.nowMs + MANIFEST_TTL_MS).toISOString(),
    issuer: input.issuer,
    nonce: input.nonce ?? randomBytes(16).toString("base64url"),
    allowedTypes: ROLE_TYPES[input.issuer.role],
  }
}

// ---------------------------------------------------------------------------
// Intake tokens (single-use, scoped, stored only as a hash)
// ---------------------------------------------------------------------------

export type IntakeTokenRecord = {
  id: string
  tokenHash: string
  weekEnding: string
  factPackHash: string
  role: IntakeRole
  allowedTypes: SubmissionType[]
  issuerUserId: string
  issuerName: string
  nonce: string
  createdAt: string
  expiresAt: string
  usedAt: string | null
  revokedAt: string | null
  attempts: number
}

const TOKEN_RE = /^mit_[A-Za-z0-9_-]{43}$/
export const hashToken = (token: string) => sha256(`muse-intake-token/v1:${token}`)

export function mintToken(rand: (n: number) => Buffer = randomBytes): string {
  return `mit_${rand(32).toString("base64url")}`
}

/** Muse signs `${timestamp}.${idempotencyKey}.${rawBody}` with its token as the HMAC key. */
export function signIntakeBody(token: string, timestamp: string, idempotencyKey: string, rawBody: string): string {
  return createHmac("sha256", token).update(`${timestamp}.${idempotencyKey}.${rawBody}`).digest("hex")
}

export type IntakeFailure = { ok: false; status: 400 | 401 | 409 | 413 | 415 | 429 | 503; code: string; message: string }
export type RequestAuthOk = { ok: true; token: IntakeTokenRecord }

export function verifyIntakeRequest(a: {
  contentType: string | null
  authorization: string | null
  timestamp: string | null
  idempotencyKey: string | null
  signature: string | null
  rawBody: string
  nowMs: number
  findToken: (tokenHash: string) => IntakeTokenRecord | undefined
}): RequestAuthOk | IntakeFailure {
  const ct = (a.contentType ?? "").split(";")[0].trim().toLowerCase()
  if (ct !== "application/json") return { ok: false, status: 415, code: "content-type", message: "Content-Type must be application/json." }
  if (Buffer.byteLength(a.rawBody) > MAX_BODY_BYTES) return { ok: false, status: 413, code: "too-large", message: "Payload too large." }
  const m = /^Bearer (\S+)$/.exec(a.authorization ?? "")
  if (!m || !TOKEN_RE.test(m[1])) return { ok: false, status: 401, code: "token", message: "Missing or invalid intake token." }
  const token = m[1]
  const rec = a.findToken(hashToken(token))
  if (!rec) return { ok: false, status: 401, code: "token", message: "Missing or invalid intake token." }
  if (rec.revokedAt) return { ok: false, status: 401, code: "token-revoked", message: "Intake token has been revoked." }
  if (Date.parse(rec.expiresAt) <= a.nowMs) return { ok: false, status: 401, code: "token-expired", message: "Intake token has expired." }
  if (rec.usedAt) return { ok: false, status: 409, code: "token-used", message: "Intake token has already been used." }
  if (!a.timestamp || !/^\d{9,11}$/.test(a.timestamp) || Math.abs(a.nowMs - Number(a.timestamp) * 1000) > MAX_CLOCK_SKEW_MS)
    return { ok: false, status: 401, code: "timestamp", message: "Missing or out-of-window timestamp." }
  if (!a.idempotencyKey || !/^[A-Za-z0-9_-]{16,128}$/.test(a.idempotencyKey))
    return { ok: false, status: 400, code: "idempotency-key", message: "Idempotency key must be 16-128 URL-safe characters." }
  if (!a.signature || !/^[a-f0-9]{64}$/.test(a.signature) || !safeEqual(a.signature, signIntakeBody(token, a.timestamp, a.idempotencyKey, a.rawBody)))
    return { ok: false, status: 401, code: "signature", message: "Bad signature." }
  return { ok: true, token: rec }
}

// ---------------------------------------------------------------------------
// Strict submission schema
// ---------------------------------------------------------------------------

const UNSAFE = /[<>\u0000-\u001f\u007f]|javascript:|data:|on[a-z]+\s*=/i
const safeText = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !UNSAFE.test(s), { message: "Text must not contain HTML, script or control characters." })

const factIdS = z.string().regex(/^F\d{3}$/)
const isoDateS = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const claimS = z.strictObject({ text: safeText(400), factIds: z.array(factIdS).min(1).max(6) })
const actionS = z.strictObject({
  title: safeText(120, 3),
  owner: safeText(80),
  baselineFactId: factIdS,
  successMetricFactId: factIdS,
  dueDate: isoDateS,
  reviewDate: isoDateS,
  effort: z.enum(["S", "M", "L"]),
  expectedImpact: safeText(240, 3),
  factIds: z.array(factIdS).min(1).max(6),
})
const narrativeS = z.strictObject({
  headline: claimS,
  hardFacts: z.array(claimS).min(1).max(8),
  drivers: z.array(claimS).max(6),
  contradictions: z.array(claimS).max(4),
  unknowns: z.array(claimS).max(6),
  decisions: z.array(claimS).max(4),
  actions: z.array(actionS).max(5),
})
const raidS = z.strictObject({ ref: safeText(32), reason: claimS })
const socialClaimS = z.strictObject({ text: safeText(400), factIds: z.array(factIdS).min(1).max(6), attribution: z.boolean() })

const manifestS = z.strictObject({
  schemaVersion: z.string().max(40),
  promptVersion: z.string().max(40),
  factPackVersion: z.string().max(40),
  factPackHash: z.string().regex(/^[a-f0-9]{16,64}$/),
  weekEnding: isoDateS,
  generatedAt: z.string().max(40),
  expiresAt: z.string().max(40),
  issuer: z.strictObject({ userId: z.string().min(1).max(64), role: z.enum(["ceo", "coo", "leadership"]) }),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  allowedTypes: z.array(z.enum(SUBMISSION_TYPES)).min(1).max(5),
})

export const submissionSchema = z
  .strictObject({
    schemaVersion: z.literal(INTAKE_SCHEMA_VERSION),
    manifest: manifestS,
    manifestSignature: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    submissionType: z.enum(SUBMISSION_TYPES),
    muse: z.strictObject({ name: safeText(80), version: safeText(40).optional() }),
    narrative: narrativeS.optional(),
    actions: z.array(actionS).max(5).optional(),
    raid: z.array(raidS).max(10).optional(),
    social: z.array(socialClaimS).max(8).optional(),
  })
  .superRefine((s, ctx) => {
    const field = s.submissionType === "coo" || s.submissionType === "ceo" ? "narrative" : s.submissionType
    for (const f of ["narrative", "actions", "raid", "social"] as const) {
      if (f === field && s[f] === undefined) ctx.addIssue({ code: "custom", path: [f], message: `Required for submissionType ${s.submissionType}.` })
      if (f !== field && s[f] !== undefined) ctx.addIssue({ code: "custom", path: [f], message: `Not allowed for submissionType ${s.submissionType}.` })
    }
  })

export type Submission = z.infer<typeof submissionSchema>
export type SocialClaim = z.infer<typeof socialClaimS>
export type RaidEntry = z.infer<typeof raidS>

// ---------------------------------------------------------------------------
// Validation against the exact fact pack
// ---------------------------------------------------------------------------

export type IntakeErrorCode =
  | NarrativeError["code"]
  | "schema"
  | "json"
  | "bad-signature"
  | "manifest-expired"
  | "stale-pack"
  | "wrong-week"
  | "wrong-hash"
  | "type-not-allowed"
  | "rag-language"
  | "duplicate"
  | "unattributable-social"
  | "raid-unknown-ref"

export type IntakeError = { path: string; code: IntakeErrorCode; detail: string }

/** Errors are shown to users: cap the detail and strip anything that is not plain text. */
const clip = (s: string) => s.replace(/[^\w .,:%£\-[\]()/']/g, "").slice(0, 60)
const err = (path: string, code: IntakeErrorCode, detail = ""): IntakeError => ({ path: clip(path), code, detail: clip(detail) })

const RAG_RE = /\bRAG\b|traffic[-\s]?light|\b(?:red|amber|green)\s+(?:status|rating|flag|zone|light)\b|\b(?:is|are|now|turned|went|gone|in the)\s+(?:red|amber|green)\b/i
const ATTRIBUTION_RE = /\b(?:drove|driving|led to|resulted in|generated|attributed|because of|thanks to|converted into)\b[^.]*\b(?:bookings?|revenue|sales|takings)\b/i

export function parseSubmission(rawJson: string): { ok: true; value: Submission } | { ok: false; errors: IntakeError[] } {
  if (Buffer.byteLength(rawJson) > MAX_BODY_BYTES) return { ok: false, errors: [err("$", "schema", "payload too large")] }
  let data: unknown
  try {
    data = JSON.parse(rawJson)
  } catch {
    return { ok: false, errors: [err("$", "json", "not valid JSON")] }
  }
  const r = submissionSchema.safeParse(data)
  if (r.success) return { ok: true, value: r.data }
  return {
    ok: false,
    errors: r.error.issues.slice(0, 20).map((i) => err(i.path.join(".") || "$", "schema", i.message)),
  }
}

export type IntakeContext = {
  secret: string
  nowMs: number
  pack: FactPack
  owners: string[]
  todayISO: string
  open: OpenItem[]
  raidRefs: string[]
  /** Types the submitter may send (token scope, or the signed-in leader's role). */
  allowedTypes: SubmissionType[]
  /** When submitted with an intake token, the week + hash it was bound to. */
  token?: { weekEnding: string; factPackHash: string } | null
}

function claimsOf(s: Submission): { path: string; claim: Claim; attribution?: boolean }[] {
  const out: { path: string; claim: Claim; attribution?: boolean }[] = []
  if (s.narrative) {
    out.push({ path: "narrative.headline", claim: s.narrative.headline })
    for (const k of ["hardFacts", "drivers", "contradictions", "unknowns", "decisions"] as const)
      s.narrative[k].forEach((c, i) => out.push({ path: `narrative.${k}[${i}]`, claim: c }))
  }
  s.raid?.forEach((r, i) => out.push({ path: `raid[${i}].reason`, claim: r.reason }))
  s.social?.forEach((c, i) => out.push({ path: `social[${i}]`, claim: { text: c.text, factIds: c.factIds }, attribution: c.attribution }))
  return out
}

function actionsOf(s: Submission): { prefix: string; list: ProposedAction[] } {
  if (s.narrative) return { prefix: "narrative.actions", list: s.narrative.actions }
  return { prefix: "actions", list: s.actions ?? [] }
}

export function validateSubmission(s: Submission, ctx: IntakeContext): IntakeError[] {
  const m = s.manifest
  // 1. Provenance: the manifest must be one this app signed, still live, and for this exact pack.
  if (!safeEqual(s.manifestSignature, signManifest(ctx.secret, m as Manifest))) return [err("manifest", "bad-signature", "manifest signature does not match")]
  if (!(Date.parse(m.expiresAt) > ctx.nowMs)) return [err("manifest.expiresAt", "manifest-expired", m.expiresAt)]
  if (ctx.token) {
    if (ctx.token.weekEnding !== m.weekEnding) return [err("manifest.weekEnding", "wrong-week", m.weekEnding)]
    if (ctx.token.factPackHash !== m.factPackHash) return [err("manifest.factPackHash", "wrong-hash", m.factPackHash.slice(0, 12))]
  }
  if (m.weekEnding !== ctx.pack.weekEnding) return [err("manifest.weekEnding", "wrong-week", m.weekEnding)]
  if (m.factPackHash !== ctx.pack.hash || m.factPackVersion !== ctx.pack.version)
    return [err("manifest.factPackHash", "stale-pack", "fact pack changed since export; export again")]
  if (!m.allowedTypes.includes(s.submissionType) || !ctx.allowedTypes.includes(s.submissionType))
    return [err("submissionType", "type-not-allowed", s.submissionType)]

  // 2. Content: every number and citation checked against the pack.
  const errors: IntakeError[] = []
  const vctx = { pack: ctx.pack, owners: ctx.owners, todayISO: ctx.todayISO, maxHorizonDays: HORIZON_DAYS }
  if (s.narrative) {
    for (const e of validateNarrative(s.narrative, vctx)) errors.push(err(`narrative.${e.path}`, e.code, e.detail))
  } else {
    const { prefix, list } = actionsOf(s)
    for (const e of validateActions(list, vctx, prefix)) errors.push(err(e.path, e.code, e.detail))
    const tmp: NarrativeError[] = []
    for (const c of claimsOf(s)) checkClaim(c.path, c.claim, vctx, tmp)
    for (const e of tmp) errors.push(err(e.path, e.code, e.detail))
  }

  const funnel = socialFunnel(ctx.pack)
  const attributableIds = new Set(funnel.stages.slice(4).filter((st) => st.value !== null && st.factId).map((st) => st.factId!))
  for (const c of claimsOf(s)) {
    if (RAG_RE.test(c.claim.text)) errors.push(err(c.path, "rag-language", "colour-band language"))
    const isAttribution = c.attribution === true || ATTRIBUTION_RE.test(c.claim.text)
    if (isAttribution && (funnel.attribution !== "available" || !c.claim.factIds.some((id) => attributableIds.has(id))))
      errors.push(err(c.path, "unattributable-social", "no booking or revenue funnel facts support this"))
  }

  const { prefix, list } = actionsOf(s)
  const seen: OpenItem[] = []
  list.forEach((a, i) => {
    if (RAG_RE.test(`${a.title} ${a.expectedImpact}`)) errors.push(err(`${prefix}[${i}]`, "rag-language", "colour-band language"))
    const dup = findDuplicate(a.title, [...ctx.open, ...seen])
    if (dup) errors.push(err(`${prefix}[${i}].title`, "duplicate", dup.ref))
    seen.push({ ref: `${prefix}[${i}]`, title: a.title })
  })

  const refs = new Set(ctx.raidRefs)
  s.raid?.forEach((r, i) => {
    if (!refs.has(r.ref)) errors.push(err(`raid[${i}].ref`, "raid-unknown-ref", r.ref))
  })
  return errors
}

// ---------------------------------------------------------------------------
// Export: fact-pack file + Muse prompt pack
// ---------------------------------------------------------------------------

export function exampleSubmission(manifest: Manifest, signature: string, type: SubmissionType, pack: FactPack): Record<string, unknown> {
  const f = pack.facts.find((x) => !x.missing) ?? pack.facts[0]
  const id = f?.id ?? "F001"
  const claim = { text: "One factual sentence quoting a number exactly as it appears in the cited fact.", factIds: [id] }
  const base = { schemaVersion: INTAKE_SCHEMA_VERSION, manifest, manifestSignature: signature, submissionType: type, muse: { name: "Muse", version: "optional" } }
  if (type === "coo" || type === "ceo")
    return { ...base, narrative: { headline: claim, hardFacts: [claim], drivers: [], contradictions: [], unknowns: [], decisions: [], actions: [] } }
  if (type === "actions") return { ...base, actions: [] }
  if (type === "raid") return { ...base, raid: [] }
  return { ...base, social: [{ ...claim, attribution: false }] }
}

export function buildPromptPack(input: {
  manifest: Manifest
  signature: string
  pack: FactPack
  owners: string[]
  raidRefs: string[]
  todayISO: string
}): string {
  const { manifest: m } = input
  const examples = m.allowedTypes.map((t) => `--- ${t} ---\n${JSON.stringify(exampleSubmission(m, input.signature, t, input.pack), null, 2)}`).join("\n\n")
  return `You are Muse, the performance analyst for Less Than Zero, a multi-site barbershop group.
Write the analysis for the week ending ${m.weekEnding} using ONLY the fact pack below.

Rules (submissions that break any rule are rejected automatically):
- Every claim cites the fact IDs (e.g. F004) that support it in "factIds".
- Use only numbers that appear in the cited facts (actual, target, variance, variancePct, previous, wowDelta, wowPct, trend4Avg, sampleSize), rounded no more finely than the fact. Never calculate new numbers.
- A fact with status "insufficient-data" is unknown. Put it in "unknowns"; never treat it as zero or on track.
- Describe performance only as actual vs target, variance and trend. Do not use RAG, red/amber/green or traffic-light language.
- Do not claim social activity drove bookings or revenue unless the booking and revenue funnel facts have data, and cite them.
- Action owners must be copied verbatim from the owner list. Due and review dates must be on or after ${input.todayISO} and within ${HORIZON_DAYS} days. Each action needs a baseline fact with data and a success-metric fact. Zero actions is a valid answer.
- RAID entries may only reference these refs: ${input.raidRefs.length ? input.raidRefs.join(", ") : "(none open)"}. Zero RAID entries is a valid answer.
- Plain text only: no HTML, markdown links or scripts.
- Return ONE strict JSON object matching the example for the submission type you were asked for. Copy "manifest" and "manifestSignature" exactly. Add no other fields.

Allowed submission types for this export: ${m.allowedTypes.join(", ")}
Current owners (verbatim): ${input.owners.join("; ") || "(none)"}

Examples:
${examples}

Fact pack (${m.factPackVersion}, hash ${m.factPackHash}):
${JSON.stringify(packForModel(input.pack))}`
}

export function buildExportFile(input: {
  manifest: Manifest
  signature: string
  pack: FactPack
  owners: string[]
  raidRefs: string[]
  todayISO: string
}) {
  return {
    manifest: input.manifest,
    manifestSignature: input.signature,
    todayISO: input.todayISO,
    horizonDays: HORIZON_DAYS,
    owners: input.owners,
    raidRefs: input.raidRefs,
    examples: Object.fromEntries(input.manifest.allowedTypes.map((t) => [t, exampleSubmission(input.manifest, input.signature, t, input.pack)])),
    factPack: packForModel(input.pack),
  }
}

// ---------------------------------------------------------------------------
// Review helpers
// ---------------------------------------------------------------------------

export type SectionDiff = { section: string; added: string[]; removed: string[]; kept: number }

/** Claim-level diff of a submitted narrative against the deterministic fallback. */
export function narrativeDiff(submitted: Narrative, pack: FactPack, kind: "coo" | "ceo"): SectionDiff[] {
  const fb = fallbackNarrative(pack, kind)
  const sections = ["hardFacts", "drivers", "contradictions", "unknowns", "decisions"] as const
  const norm = (c: Claim) => c.text.trim().toLowerCase()
  return [
    { section: "headline", a: [submitted.headline], b: [fb.headline] },
    ...sections.map((k) => ({ section: k, a: submitted[k], b: fb[k] })),
  ].map(({ section, a, b }) => {
    const before = new Set(b.map(norm))
    const after = new Set(a.map(norm))
    return {
      section,
      added: a.filter((c) => !before.has(norm(c))).map((c) => c.text),
      removed: b.filter((c) => !after.has(norm(c))).map((c) => c.text),
      kept: a.filter((c) => before.has(norm(c))).length,
    }
  })
}

export function citedFacts(s: Submission, pack: FactPack): string[] {
  const ids = new Set<string>()
  for (const c of claimsOf(s)) c.claim.factIds.forEach((i) => ids.add(i))
  for (const a of actionsOf(s).list) [...a.factIds, a.baselineFactId, a.successMetricFactId].forEach((i) => ids.add(i))
  return [...ids].filter((i) => factById(pack, i)).sort()
}
