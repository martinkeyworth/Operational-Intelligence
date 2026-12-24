import "server-only"
import { cache } from "react"
import { createHash } from "node:crypto"
import { and, desc, eq, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { apprenticeDeclarations, contentUploads, takingsLineEntries } from "@/lib/db/schema"
import {
  declarationCanStartContent,
  ownerPrefix,
  takingsLineCanStartContent,
  type ContentSourceKind,
} from "@/lib/content-upload-shared"

export const CONTENT_SCHEMA_PENDING =
  "Uploads aren't switched on yet: the content uploads database migration hasn't been applied. Nothing was uploaded."
export const CONTENT_PREVIEW_LOCK =
  "Uploads are switched off on preview deployments because they share the live database. Nothing was uploaded."
export const CONTENT_STORAGE_MISSING = "File storage isn't connected. Nothing was uploaded."

/** scripts/content-uploads.sql has been applied. */
export const contentUploadSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const res = await db.execute(sql`select to_regclass('public.content_uploads') is not null as ok`)
    const row =
      (res as unknown as { rows: Record<string, unknown>[] }).rows?.[0] ??
      (res as unknown as Record<string, unknown>[])[0]
    return row?.ok === true
  } catch (e) {
    console.error("[content-upload] schema readiness check failed", e)
    return false
  }
})

/** Why an upload must not happen right now, or null when it may. Checked before any file is stored. */
export async function contentWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview") return CONTENT_PREVIEW_LOCK
  if (!process.env.BLOB_READ_WRITE_TOKEN) return CONTENT_STORAGE_MISSING
  if (!(await contentUploadSchemaReady())) return CONTENT_SCHEMA_PENDING
  return null
}

export function ownerPrefixForUser(userId: string): string {
  return ownerPrefix(createHash("sha256").update(userId).digest("hex").slice(0, 32))
}

export type ResolvedSource = {
  kind: ContentSourceKind
  id: number
  /** Site the submission was made at, when it records one. */
  siteId: number | null
  service: string | null
  serviceDate: string
  summary: string
}

/**
 * Look up the submission an upload was started from and confirm it is the
 * uploader's own. Tags (service, date, location) always come from the stored
 * submission, never from the browser.
 */
export async function resolveContentSource(
  kind: ContentSourceKind,
  id: number,
  barberId: number | null,
): Promise<ResolvedSource | null> {
  if (barberId == null) return null
  if (kind === "takings-line") {
    const [line] = await db
      .select({
        id: takingsLineEntries.id,
        barberId: takingsLineEntries.barberId,
        siteId: takingsLineEntries.siteId,
        date: takingsLineEntries.date,
        kind: takingsLineEntries.kind,
        method: takingsLineEntries.method,
        amount: takingsLineEntries.amount,
      })
      .from(takingsLineEntries)
      .where(eq(takingsLineEntries.id, id))
    if (!line || !takingsLineCanStartContent(line, barberId)) return null
    return {
      kind,
      id: line.id,
      siteId: line.siteId,
      service: "Cut",
      serviceDate: String(line.date),
      summary: `Cut · £${Number(line.amount).toFixed(2)} ${line.method}`,
    }
  }
  const [decl] = await db
    .select({
      id: apprenticeDeclarations.id,
      barberId: apprenticeDeclarations.barberId,
      role: apprenticeDeclarations.role,
      weekEnding: apprenticeDeclarations.weekEnding,
    })
    .from(apprenticeDeclarations)
    .where(eq(apprenticeDeclarations.id, id))
  if (!decl || !declarationCanStartContent(decl, barberId)) return null
  return {
    kind,
    id: decl.id,
    siteId: null,
    service: null,
    serviceDate: String(decl.weekEnding),
    summary: "Weekly hours declaration",
  }
}

export type ContentUploadRow = typeof contentUploads.$inferSelect

export async function listMyUploads(userId: string, limit = 20): Promise<ContentUploadRow[]> {
  if (!(await contentUploadSchemaReady())) return []
  return db
    .select()
    .from(contentUploads)
    .where(eq(contentUploads.uploaderUserId, userId))
    .orderBy(desc(contentUploads.uploadedAt))
    .limit(limit)
}

export async function listQueue(filters: { location: string | null; status: string | null }, limit = 200) {
  if (!(await contentUploadSchemaReady())) return null
  const where = and(
    filters.location ? eq(contentUploads.location, filters.location) : undefined,
    filters.status ? eq(contentUploads.status, filters.status) : undefined,
  )
  return db.select().from(contentUploads).where(where).orderBy(desc(contentUploads.uploadedAt)).limit(limit)
}

export async function getUpload(id: number): Promise<ContentUploadRow | null> {
  if (!(await contentUploadSchemaReady())) return null
  const [row] = await db.select().from(contentUploads).where(eq(contentUploads.id, id))
  return row ?? null
}
