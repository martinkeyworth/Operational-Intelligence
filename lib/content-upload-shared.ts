// Pure rules for staff content uploads (/content-upload) and the leaders'
// queue (/content-upload/queue). No DB or Blob access so they can be unit tested.

import { COMPANY_TEAM_EMAILS } from "./access-types"

export const CONTENT_UPLOAD_HREF = "/content-upload"
export const CONTENT_UPLOAD_LABEL = "Upload content"
export const CONTENT_QUEUE_HREF = "/content-upload/queue"
export const CONTENT_QUEUE_LABEL = "Content queue"
export const ADD_PHOTO_OF_CUT_LABEL = "Add a photo of this cut"

export const CONTENT_LOCATIONS = [
  { key: "soresby", label: "Soresby", siteId: 1 },
  { key: "woodseats", label: "Woodseats", siteId: 3 },
  { key: "training", label: "Training (Academy)", siteId: 4 },
] as const

export type ContentLocation = (typeof CONTENT_LOCATIONS)[number]["key"]

export function isContentLocation(v: unknown): v is ContentLocation {
  return CONTENT_LOCATIONS.some((l) => l.key === v)
}

export function locationLabel(key: string): string {
  return CONTENT_LOCATIONS.find((l) => l.key === key)?.label ?? key
}

/** Default location from the person's own site. Cavendish (and anything else) gets none. */
export function defaultLocationForSite(siteId: number | null | undefined): ContentLocation | null {
  return CONTENT_LOCATIONS.find((l) => l.siteId === siteId)?.key ?? null
}

export const CONTENT_STATUSES = [
  { key: "awaiting-grading", label: "Awaiting grading" },
  { key: "graded", label: "Graded" },
  { key: "standard-approved", label: "Standard check: Approved" },
  { key: "standard-rejected", label: "Standard check: Rejected" },
  { key: "posted", label: "Posted" },
] as const

export type ContentStatus = (typeof CONTENT_STATUSES)[number]["key"]
export const INITIAL_CONTENT_STATUS: ContentStatus = "awaiting-grading"

export function isContentStatus(v: unknown): v is ContentStatus {
  return CONTENT_STATUSES.some((s) => s.key === v)
}

export function statusLabel(key: string): string {
  return CONTENT_STATUSES.find((s) => s.key === key)?.label ?? key
}

/** Originals, so the only cap is a generous one per file. */
export const MAX_CONTENT_FILE_BYTES = 2 * 1024 * 1024 * 1024
export const MAX_FILES_PER_BATCH = 30
export const MAX_NOTE_LENGTH = 300
export const ALLOWED_CONTENT_TYPES = ["image/*", "video/*"] as const

export type ContentFileType = "photo" | "video"

export function fileTypeFor(contentType: string | null | undefined): ContentFileType | null {
  const t = (contentType ?? "").toLowerCase().split(";")[0].trim()
  // SVG can carry script, so it is never accepted as a "photo".
  if (t === "image/svg+xml") return null
  if (t.startsWith("image/")) return "photo"
  if (t.startsWith("video/")) return "video"
  return null
}

export function cleanNote(raw: unknown): { ok: true; note: string | null } | { ok: false; error: string } {
  if (raw == null) return { ok: true, note: null }
  if (typeof raw !== "string") return { ok: false, error: "The note must be text." }
  const note = raw.trim()
  if (note.length > MAX_NOTE_LENGTH) return { ok: false, error: `Keep the note under ${MAX_NOTE_LENGTH} characters.` }
  return { ok: true, note: note || null }
}

/** A safe single filename segment; keeps the extension so phones' HEIC/MOV survive. */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^\.+/, "")
    .slice(-100)
  return cleaned || "file"
}

/** Each uploader writes only under their own prefix (derived from a hash of their login id). */
export function ownerPrefix(ownerHash: string): string {
  return `content-uploads/${ownerHash}/`
}

export function isOwnedPathname(prefix: string, pathname: unknown): pathname is string {
  if (typeof pathname !== "string" || !pathname.startsWith(prefix)) return false
  return /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,180}$/.test(pathname.slice(prefix.length))
}

/** The five leaders only (Martin, Cosmin, Mario, Luke, Ravi). */
export function canViewContentQueue(email: string | null | undefined): boolean {
  return COMPANY_TEAM_EMAILS.includes((email ?? "").trim().toLowerCase())
}

/** Leaders see every upload; anyone else only their own. */
export function canViewUploadFile(viewer: { id: string; email: string }, upload: { uploaderUserId: string }): boolean {
  return canViewContentQueue(viewer.email) || viewer.id === upload.uploaderUserId
}

// --- Where an upload came from ---------------------------------------------

export const CONTENT_SOURCE_KINDS = ["takings-line", "apprentice-declaration"] as const
export type ContentSourceKind = (typeof CONTENT_SOURCE_KINDS)[number]

export function isContentSourceKind(v: unknown): v is ContentSourceKind {
  return CONTENT_SOURCE_KINDS.some((k) => k === v)
}

export function parseSourceParams(
  kind: unknown,
  id: unknown,
): { kind: ContentSourceKind; id: number } | null {
  if (!isContentSourceKind(kind)) return null
  const n = typeof id === "number" ? id : Number(id)
  if (!Number.isInteger(n) || n <= 0) return null
  return { kind, id: n }
}

export function addPhotoHref(kind: ContentSourceKind, id: number): string {
  return `${CONTENT_UPLOAD_HREF}?source=${kind}&id=${id}`
}

/** A takings line can start the content flow only when it's the barber's own completed cut. */
export function takingsLineCanStartContent(
  line: { barberId: number; kind: string },
  barberId: number,
): boolean {
  return line.barberId === barberId && line.kind === "cut"
}

/** An apprentice's own work/hours declaration (never the manager's side). */
export function declarationCanStartContent(
  decl: { barberId: number; role: string },
  barberId: number,
): boolean {
  return decl.barberId === barberId && decl.role === "apprentice"
}

export function sourceLabel(kind: string | null, id: number | null): string | null {
  if (!kind || id == null) return null
  if (kind === "takings-line") return `Takings entry #${id}`
  if (kind === "apprentice-declaration") return `Apprentice hours declaration #${id}`
  return null
}

// --- Display ---------------------------------------------------------------

/** UK time, always: "24 Dec 2026, 19:43". */
export function fmtLondonDateTime(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date)
}

/** The Europe/London calendar date (YYYY-MM-DD) for an instant. */
export function londonDateOf(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d)
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export type QueueFilters = { location: ContentLocation | null; status: ContentStatus | null }

export function parseQueueFilters(sp: { location?: unknown; status?: unknown }): QueueFilters {
  return {
    location: isContentLocation(sp.location) ? sp.location : null,
    status: isContentStatus(sp.status) ? sp.status : null,
  }
}

export function filterUploads<T extends { location: string; status: string }>(rows: T[], f: QueueFilters): T[] {
  return rows.filter((r) => (!f.location || r.location === f.location) && (!f.status || r.status === f.status))
}

/** Exact origin match, or a "https://*.example.com" wildcard entry (subdomains only). */
export function originAllowed(origin: string | null | undefined, patterns: readonly string[]): boolean {
  if (!origin || origin === "null") return false
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  const normalised = `${url.protocol}//${url.host}`
  return patterns.some((p) => {
    if (!p.includes("*")) return p.replace(/\/+$/, "") === normalised
    const m = /^(https?:)\/\/\*\.(.+)$/.exec(p)
    if (!m) return false
    return url.protocol === m[1] && url.host.endsWith(`.${m[2]}`) && url.host.length > m[2].length + 1
  })
}
