"use server"

import { revalidatePath } from "next/cache"
import { head } from "@vercel/blob"
import { requireUser } from "@/lib/access"
import { db } from "@/lib/db"
import { contentUploads } from "@/lib/db/schema"
import { resolveBarberForUser } from "@/lib/team"
import { audit } from "@/lib/hr-audit"
import {
  CONTENT_LOCATIONS,
  CONTENT_QUEUE_HREF,
  CONTENT_UPLOAD_HREF,
  INITIAL_CONTENT_STATUS,
  MAX_CONTENT_FILE_BYTES,
  MAX_FILES_PER_BATCH,
  cleanNote,
  defaultLocationForSite,
  fileTypeFor,
  isContentLocation,
  isOwnedPathname,
  locationLabel,
  londonDateOf,
  parseSourceParams,
  sourceLabel,
} from "@/lib/content-upload-shared"
import { contentWriteBlock, ownerPrefixForUser, resolveContentSource } from "@/lib/content-upload"

type RecordResult = { ok: true; recorded: number; skipped: number } | { ok: false; error: string }

/**
 * Record files the browser has just uploaded to the private Blob store. Every
 * tag the server can know (uploader, size, type, the submission's service and
 * date) is taken from the server, never from the request.
 */
export async function recordContentUploads(input: {
  files: { pathname: string; fileName: string }[]
  location: string
  note?: string | null
  sourceKind?: string | null
  sourceId?: number | null
}): Promise<RecordResult> {
  const user = await requireUser()
  const block = await contentWriteBlock()
  if (block) return { ok: false, error: block }

  if (!Array.isArray(input.files) || input.files.length === 0) return { ok: false, error: "Choose at least one file." }
  if (input.files.length > MAX_FILES_PER_BATCH)
    return { ok: false, error: `Upload up to ${MAX_FILES_PER_BATCH} files at a time.` }

  const note = cleanNote(input.note)
  if (!note.ok) return { ok: false, error: note.error }

  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })

  let source: Awaited<ReturnType<typeof resolveContentSource>> = null
  if (input.sourceKind != null || input.sourceId != null) {
    const parsed = parseSourceParams(input.sourceKind, input.sourceId)
    source = parsed ? await resolveContentSource(parsed.kind, parsed.id, barber?.id ?? null) : null
    if (!source) return { ok: false, error: "That submission isn't yours or no longer exists." }
  }

  // A takings entry fixes its own location; otherwise the uploader's choice.
  const location = (source?.siteId != null ? defaultLocationForSite(source.siteId) : null) ?? input.location
  if (!isContentLocation(location)) return { ok: false, error: "Pick a location: Soresby, Woodseats or Training." }
  const siteId = CONTENT_LOCATIONS.find((l) => l.key === location)!.siteId

  const prefix = ownerPrefixForUser(user.id)
  const uploaderName = (user.name || user.email).slice(0, 200)
  let recorded = 0
  let skipped = 0

  for (const f of input.files) {
    if (!isOwnedPathname(prefix, f?.pathname)) {
      skipped++
      continue
    }
    let meta: Awaited<ReturnType<typeof head>>
    try {
      meta = await head(f.pathname)
    } catch {
      skipped++
      continue
    }
    const fileType = fileTypeFor(meta.contentType)
    if (!fileType || meta.size <= 0 || meta.size > MAX_CONTENT_FILE_BYTES) {
      skipped++
      continue
    }
    const fileName = (typeof f.fileName === "string" && f.fileName.trim() ? f.fileName.trim() : f.pathname.split("/").pop()!)
      .slice(0, 200)
    const now = new Date()
    const [row] = await db
      .insert(contentUploads)
      .values({
        barberId: barber?.id ?? null,
        uploaderUserId: user.id,
        uploaderName,
        location,
        siteId,
        note: note.note,
        blobPathname: f.pathname,
        fileUrl: meta.url,
        fileName,
        contentType: meta.contentType,
        fileType,
        sizeBytes: meta.size,
        status: INITIAL_CONTENT_STATUS,
        sourceKind: source?.kind ?? null,
        sourceId: source?.id ?? null,
        service: source?.service ?? null,
        serviceDate: source?.serviceDate ?? null,
        uploadedAt: now,
        uploadedOnLondon: londonDateOf(now),
      })
      .onConflictDoNothing()
      .returning({ id: contentUploads.id })
    if (!row) {
      skipped++
      continue
    }
    recorded++
    const from = sourceLabel(source?.kind ?? null, source?.id ?? null)
    await audit({
      barberId: barber?.id ?? null,
      entity: "content-upload",
      entityId: row.id,
      action: "uploaded",
      summary: `${fileType === "photo" ? "Photo" : "Video"} uploaded for ${locationLabel(location)}${from ? ` from ${from}` : ""}`,
      detail: {
        location,
        fileType,
        sizeBytes: meta.size,
        contentType: meta.contentType,
        note: note.note,
        sourceKind: source?.kind ?? null,
        sourceId: source?.id ?? null,
      },
      actor: { id: user.id, name: uploaderName },
    })
  }

  revalidatePath(CONTENT_UPLOAD_HREF)
  revalidatePath(CONTENT_QUEUE_HREF)
  if (recorded === 0) return { ok: false, error: "None of the files could be saved. Try uploading them again." }
  return { ok: true, recorded, skipped }
}
