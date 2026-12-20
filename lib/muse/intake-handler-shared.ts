import type { FactPack } from "@/lib/muse/fact-pack-shared"
import type { OpenItem } from "@/lib/muse/loop-shared"
import {
  DISABLED_MESSAGE,
  ROLE_TYPES,
  buildExportFile,
  buildManifest,
  buildPromptPack,
  citedFacts,
  parseSubmission,
  signManifest,
  validateSubmission,
  verifyIntakeRequest,
  type IntakeError,
  type IntakeRole,
  type IntakeTokenRecord,
  type SubmissionType,
} from "@/lib/muse/intake-shared"
import type { MemoryIntakeStore } from "@/lib/muse/intake-memory-shared"

export type IntakeData = { pack: FactPack; owners: string[]; open: OpenItem[]; raidRefs: string[]; todayISO: string }
export type Viewer = { userId: string; name: string; role: IntakeRole }
export type IntakeDeps = { secret: string | null; store: MemoryIntakeStore | null; load: () => Promise<IntakeData> }

export type SubmitResult =
  | { ok: true; status: 201 | 200; draftId: string; duplicate: boolean }
  | { ok: false; status: number; code: string; message: string; errors?: IntakeError[] }

const disabled = { ok: false as const, status: 503, code: "disabled", message: DISABLED_MESSAGE }

const CHECKS = [
  "manifest signature",
  "manifest expiry",
  "token week and fact-pack hash",
  "current week and fact-pack hash",
  "submission type allowed",
  "strict schema, no extra fields, plain text",
  "every number matches a cited fact",
  "every citation exists",
  "owners and dates",
  "action baseline and success metric",
  "duplicates against open actions and RAID",
  "social attribution supported by funnel facts",
  "no colour-band language",
]

function storeDraft(store: MemoryIntakeStore, raw: string, data: IntakeData, submitter: Viewer & { via: "paste" | "api" }, nowMs: number, ctxExtra: { allowedTypes: SubmissionType[]; token: IntakeTokenRecord | null; secret: string }): SubmitResult {
  const parsed = parseSubmission(raw)
  if (!parsed.ok) {
    store.audit("submission-rejected", submitter.userId, null, parsed.errors.map((e) => e.code), nowMs)
    return { ok: false, status: 422, code: "invalid", message: "Submission failed validation.", errors: parsed.errors }
  }
  const s = parsed.value
  const errors = validateSubmission(s, {
    secret: ctxExtra.secret,
    nowMs,
    pack: data.pack,
    owners: data.owners,
    todayISO: data.todayISO,
    open: [...data.open, ...store.register().map((r) => ({ ref: r.id, title: r.action.title }))],
    raidRefs: data.raidRefs,
    allowedTypes: ctxExtra.allowedTypes,
    token: ctxExtra.token ? { weekEnding: ctxExtra.token.weekEnding, factPackHash: ctxExtra.token.factPackHash } : null,
  })
  if (errors.length > 0) {
    store.audit("submission-rejected", submitter.userId, ctxExtra.token?.id ?? null, [...new Set(errors.map((e) => e.code))], nowMs)
    return { ok: false, status: 422, code: "invalid", message: "Submission failed validation.", errors: errors.slice(0, 50) }
  }
  const before = store.listDrafts().length
  const draft = store.addDraft(
    {
      type: s.submissionType,
      weekEnding: s.manifest.weekEnding,
      factPackHash: s.manifest.factPackHash,
      factPackVersion: s.manifest.factPackVersion,
      promptVersion: s.manifest.promptVersion,
      submittedBy: { userId: submitter.userId, name: submitter.name, role: submitter.role, via: submitter.via },
      muse: s.muse,
      payload: s,
      checks: CHECKS,
      citedFacts: citedFacts(s, data.pack),
    },
    nowMs,
  )
  const duplicate = store.listDrafts().length === before
  return { ok: true, status: duplicate ? 200 : 201, draftId: draft.id, duplicate }
}

/** POST /api/muse/intake — a leader's Muse, holding a single-use scoped token. */
export async function handleApiSubmission(
  req: { header: (name: string) => string | null; rawBody: string; clientKey: string; nowMs: number },
  deps: IntakeDeps,
): Promise<SubmitResult> {
  if (!deps.secret || !deps.store) return disabled
  const store = deps.store
  if (!store.allow(`ip:${req.clientKey}`, req.nowMs)) return { ok: false, status: 429, code: "rate-limited", message: "Too many requests." }
  const auth = verifyIntakeRequest({
    contentType: req.header("content-type"),
    authorization: req.header("authorization"),
    timestamp: req.header("x-muse-timestamp"),
    idempotencyKey: req.header("x-muse-idempotency-key"),
    signature: req.header("x-muse-signature"),
    rawBody: req.rawBody,
    nowMs: req.nowMs,
    findToken: (h) => store.findTokenByHash(h),
  })
  if (!auth.ok) return auth
  const token = auth.token
  if (!store.claimIdempotencyKey(token.id, req.header("x-muse-idempotency-key")!, req.nowMs))
    return { ok: false, status: 409, code: "replay", message: "This request has already been received." }
  store.audit("submission-received", token.issuerUserId, token.id, ["api"], req.nowMs)

  const data = await deps.load()
  const result = storeDraft(store, req.rawBody, data, { userId: token.issuerUserId, name: token.issuerName, role: token.role, via: "api" }, req.nowMs, {
    allowedTypes: token.allowedTypes,
    token,
    secret: deps.secret,
  })
  if (!result.ok) {
    store.recordFailedAttempt(token.id, req.nowMs)
    return result
  }
  if (!store.consumeToken(token.id, req.nowMs)) return { ok: false, status: 409, code: "token-used", message: "Intake token has already been used." }
  return result
}

/** Signed-in leader pastes or uploads Muse's JSON. Session auth replaces the token. */
export async function handlePasteSubmission(raw: string, viewer: Viewer, deps: IntakeDeps, nowMs: number): Promise<SubmitResult> {
  if (!deps.secret || !deps.store) return disabled
  if (!deps.store.allow(`user:${viewer.userId}`, nowMs, 10)) return { ok: false, status: 429, code: "rate-limited", message: "Too many submissions. Try again in a minute." }
  deps.store.audit("submission-received", viewer.userId, null, ["paste"], nowMs)
  const data = await deps.load()
  return storeDraft(deps.store, raw, data, { ...viewer, via: "paste" }, nowMs, { allowedTypes: ROLE_TYPES[viewer.role], token: null, secret: deps.secret })
}

export type ExportBundle = { fileName: string; file: string; promptPack: string; manifestNonce: string; expiresAt: string }

export async function handleExport(viewer: Viewer, deps: IntakeDeps, nowMs: number): Promise<{ ok: true; bundle: ExportBundle } | { ok: false; message: string }> {
  if (!deps.secret || !deps.store) return { ok: false, message: DISABLED_MESSAGE }
  const data = await deps.load()
  const manifest = buildManifest({ pack: data.pack, issuer: { userId: viewer.userId, role: viewer.role }, nowMs })
  const signature = signManifest(deps.secret, manifest)
  const common = { manifest, signature, pack: data.pack, owners: data.owners, raidRefs: data.raidRefs, todayISO: data.todayISO }
  deps.store.audit("export", viewer.userId, manifest.nonce, [viewer.role, manifest.weekEnding], nowMs)
  return {
    ok: true,
    bundle: {
      fileName: `muse-fact-pack-${manifest.weekEnding}-${manifest.factPackHash.slice(0, 8)}.json`,
      file: JSON.stringify(buildExportFile(common), null, 2),
      promptPack: buildPromptPack(common),
      manifestNonce: manifest.nonce,
      expiresAt: manifest.expiresAt,
    },
  }
}

export async function handleCreateToken(viewer: Viewer, deps: IntakeDeps, nowMs: number): Promise<{ ok: true; token: string; id: string; expiresAt: string } | { ok: false; message: string }> {
  if (!deps.secret || !deps.store) return { ok: false, message: DISABLED_MESSAGE }
  if (!deps.store.allow(`token:${viewer.userId}`, nowMs, 5)) return { ok: false, message: "Too many tokens created. Try again in a minute." }
  const data = await deps.load()
  const { token, record } = deps.store.createToken({
    weekEnding: data.pack.weekEnding,
    factPackHash: data.pack.hash,
    role: viewer.role,
    allowedTypes: ROLE_TYPES[viewer.role],
    issuer: { userId: viewer.userId, name: viewer.name },
    nowMs,
  })
  return { ok: true, token, id: record.id, expiresAt: record.expiresAt }
}
