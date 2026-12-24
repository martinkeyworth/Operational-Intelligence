"use client"

import { useId, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { upload } from "@vercel/blob/client"
import { ImagePlus, Loader2, X } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { recordContentUploads } from "@/app/content-upload/actions"
import {
  CONTENT_LOCATIONS,
  MAX_CONTENT_FILE_BYTES,
  MAX_FILES_PER_BATCH,
  MAX_NOTE_LENGTH,
  fileTypeFor,
  fmtBytes,
  safeFileName,
  type ContentLocation,
} from "@/lib/content-upload-shared"

type Source = { kind: string; id: number; label: string; locked: ContentLocation | null } | null

export function ContentUploader({
  prefix,
  defaultLocation,
  defaultNote,
  source,
  blockedReason,
  skipHref,
}: {
  prefix: string
  defaultLocation: ContentLocation | null
  defaultNote: string | null
  source: Source
  blockedReason: string | null
  skipHref: string | null
}) {
  const router = useRouter()
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [location, setLocation] = useState<ContentLocation | null>(source?.locked ?? defaultLocation)
  const [note, setNote] = useState(defaultNote ?? "")
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  function pick(list: FileList | null) {
    setError(null)
    setDone(null)
    if (!list) return
    const chosen = Array.from(list)
    const bad = chosen.filter((f) => !fileTypeFor(f.type) || f.size > MAX_CONTENT_FILE_BYTES)
    const good = chosen.filter((f) => !bad.includes(f))
    const merged = [...files, ...good].slice(0, MAX_FILES_PER_BATCH)
    setFiles(merged)
    if (bad.length) setError(`${bad.length} file${bad.length === 1 ? " isn't" : "s aren't"} a photo or video under 2 GB and ${bad.length === 1 ? "was" : "were"} left out.`)
    else if (files.length + good.length > MAX_FILES_PER_BATCH) setError(`Up to ${MAX_FILES_PER_BATCH} files at a time.`)
    if (inputRef.current) inputRef.current.value = ""
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!location || files.length === 0 || busy) return
    setBusy(true)
    setError(null)
    setDone(null)
    const uploaded: { pathname: string; fileName: string }[] = []
    let failed = 0
    for (const [i, f] of files.entries()) {
      const key = `${i}-${f.name}`
      try {
        const blob = await upload(`${prefix}${safeFileName(f.name)}`, f, {
          access: "private",
          handleUploadUrl: "/api/content-upload/token",
          contentType: f.type,
          multipart: f.size > 50 * 1024 * 1024,
          onUploadProgress: ({ percentage }) => setProgress((p) => ({ ...p, [key]: percentage })),
        })
        uploaded.push({ pathname: blob.pathname, fileName: f.name })
      } catch {
        failed++
      }
    }
    if (uploaded.length === 0) {
      setBusy(false)
      setError("Nothing could be uploaded. Check your connection and try again.")
      return
    }
    const res = await recordContentUploads({
      files: uploaded,
      location,
      note,
      sourceKind: source?.kind ?? null,
      sourceId: source?.id ?? null,
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    const missed = failed + res.skipped
    setDone(
      `${res.recorded} file${res.recorded === 1 ? "" : "s"} uploaded and waiting for grading.${missed ? ` ${missed} couldn't be saved — try those again.` : ""}`,
    )
    setFiles([])
    setProgress({})
    router.refresh()
  }

  if (blockedReason) {
    return (
      <p role="status" className="rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
        {blockedReason}
      </p>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      {source && (
        <p className="rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
          Linked to <span className="font-medium">{source.label}</span>. The upload will be tagged from that entry.
        </p>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-foreground">Location</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {CONTENT_LOCATIONS.map((l) => (
            <Button
              key={l.key}
              type="button"
              variant={location === l.key ? "default" : "outline"}
              aria-pressed={location === l.key}
              disabled={busy || (source?.locked != null && source.locked !== l.key)}
              onClick={() => setLocation(l.key)}
              className="h-11"
            >
              {l.label}
            </Button>
          ))}
        </div>
        {!location && <p className="text-xs text-muted-foreground">Pick where the work was done.</p>}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${inputId}-note`} className="text-sm">
          Note (optional)
        </Label>
        <Textarea
          id={`${inputId}-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={MAX_NOTE_LENGTH}
          rows={2}
          placeholder="e.g. skin fade with beard trim"
          disabled={busy}
          className="text-base"
        />
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-foreground">Photos and videos</span>
        <label
          htmlFor={inputId}
          className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground hover:bg-muted focus-within:ring-2 focus-within:ring-ring"
        >
          <ImagePlus className="h-6 w-6 text-foreground" aria-hidden="true" />
          <span className="text-foreground">Choose photos or videos</span>
          <span className="text-xs">Originals, full size. Up to {MAX_FILES_PER_BATCH} at a time.</span>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept="image/*,video/*"
            multiple
            disabled={busy}
            onChange={(e) => pick(e.target.files)}
            className="sr-only"
          />
        </label>
        {files.length > 0 && (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {files.map((f, i) => {
              const key = `${i}-${f.name}`
              return (
                <li key={key} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 truncate text-foreground">{f.name}</span>
                  <span className="flex shrink-0 items-center gap-2 tabular-nums text-muted-foreground">
                    {busy ? `${Math.round(progress[key] ?? 0)}%` : fmtBytes(f.size)}
                    {!busy && (
                      <button
                        type="button"
                        onClick={() => setFiles((all) => all.filter((_, j) => j !== i))}
                        className="rounded p-1 hover:bg-muted"
                        aria-label={`Remove ${f.name}`}
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="text-sm font-medium text-foreground">
          {done}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" disabled={busy || !location || files.length === 0} className="h-11 sm:w-auto">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : `Upload ${files.length || ""}`.trim()}
        </Button>
        {skipHref && (
          <Link href={skipHref} className={`${buttonVariants({ variant: "ghost" })} h-11`}>
            {done ? "Back" : "Skip for now"}
          </Link>
        )}
      </div>
    </form>
  )
}
