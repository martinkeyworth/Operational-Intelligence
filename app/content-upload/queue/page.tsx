import Link from "next/link"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import {
  CONTENT_LOCATIONS,
  CONTENT_QUEUE_HREF,
  CONTENT_QUEUE_LABEL,
  CONTENT_STATUSES,
  canViewContentQueue,
  fmtBytes,
  fmtLondonDateTime,
  locationLabel,
  parseQueueFilters,
  sourceLabel,
  statusLabel,
  type QueueFilters,
} from "@/lib/content-upload-shared"
import { CONTENT_SCHEMA_PENDING, contentUploadSchemaReady, listQueue } from "@/lib/content-upload"
import { fmtDate } from "@/lib/format"

export const dynamic = "force-dynamic"
export const metadata = { title: "Content queue" }

function hrefWith(f: QueueFilters, change: Partial<QueueFilters>): string {
  const next = { ...f, ...change }
  const qs = new URLSearchParams()
  if (next.location) qs.set("location", next.location)
  if (next.status) qs.set("status", next.status)
  const s = qs.toString()
  return s ? `${CONTENT_QUEUE_HREF}?${s}` : CONTENT_QUEUE_HREF
}

function FilterRow({
  label,
  options,
  current,
  build,
}: {
  label: string
  options: { key: string | null; label: string }[]
  current: string | null
  build: (key: string | null) => string
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {options.map((o) => {
        const active = o.key === current
        return (
          <Link
            key={o.key ?? "all"}
            href={build(o.key)}
            aria-current={active ? "page" : undefined}
            className={`rounded-md border px-3 py-1.5 text-xs ${
              active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            {o.label}
          </Link>
        )
      })}
    </nav>
  )
}

export default async function ContentQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ location?: string; status?: string }>
}) {
  const user = await requireUser()
  if (!canViewContentQueue(user.email)) {
    return (
      <AppShell user={user}>
        <AccessNotice
          user={user}
          meta="Content"
          title={CONTENT_QUEUE_LABEL}
          reason="The content queue is for the five leaders only. You can still upload your own work."
          backHref="/content-upload"
          backLabel="Back to Upload content"
        />
      </AppShell>
    )
  }
  const filters = parseQueueFilters(await searchParams)
  const ready = await contentUploadSchemaReady()
  const rows = (ready ? await listQueue(filters) : null) ?? []

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Content"
        title={CONTENT_QUEUE_LABEL}
        subtitle="Everything staff have uploaded, newest first. Viewing only for now — grading and standard checks come later."
      />
      <div className="flex flex-col gap-4 px-5 py-6 md:px-8">
        <Card className="flex flex-col gap-3 p-4">
          <FilterRow
            label="Location"
            current={filters.location}
            options={[{ key: null, label: "All" }, ...CONTENT_LOCATIONS.map((l) => ({ key: l.key, label: l.label }))]}
            build={(k) => hrefWith(filters, { location: k as QueueFilters["location"] })}
          />
          <FilterRow
            label="Status"
            current={filters.status}
            options={[{ key: null, label: "All" }, ...CONTENT_STATUSES.map((s) => ({ key: s.key, label: s.label }))]}
            build={(k) => hrefWith(filters, { status: k as QueueFilters["status"] })}
          />
        </Card>

        {!ready ? (
          <Card className="p-4 text-sm leading-relaxed text-muted-foreground">{CONTENT_SCHEMA_PENDING}</Card>
        ) : rows.length === 0 ? (
          <Card className="p-4 text-sm text-muted-foreground">No uploads match these filters.</Card>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {rows.length} upload{rows.length === 1 ? "" : "s"}
            </p>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {rows.map((u) => {
                const src = `/api/content-upload/file/${u.id}`
                const from = sourceLabel(u.sourceKind, u.sourceId)
                return (
                  <li key={u.id}>
                    <Card className="flex h-full flex-col overflow-hidden p-0">
                      <a href={src} target="_blank" rel="noreferrer" className="block aspect-square bg-muted">
                        {u.fileType === "photo" ? (
                          // Private files come through an authenticated route, so next/image can't optimise them.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={src} alt={`Upload by ${u.uploaderName}`} loading="lazy" className="h-full w-full object-cover" />
                        ) : (
                          <video src={src} preload="metadata" muted playsInline className="h-full w-full object-cover">
                            <track kind="captions" />
                          </video>
                        )}
                        <span className="sr-only">Open {u.fileName}</span>
                      </a>
                      <div className="flex flex-1 flex-col gap-1 p-3 text-xs">
                        <span className="text-sm font-medium text-foreground">{u.uploaderName}</span>
                        <span className="text-muted-foreground">
                          {locationLabel(u.location)} · {u.fileType === "photo" ? "Photo" : "Video"} · {fmtBytes(u.sizeBytes)}
                        </span>
                        <span className="text-muted-foreground">{fmtLondonDateTime(u.uploadedAt)}</span>
                        {u.note && <span className="text-pretty text-foreground">{u.note}</span>}
                        {from && (
                          <span className="text-muted-foreground">
                            From {from}
                            {u.serviceDate ? ` (${fmtDate(String(u.serviceDate))})` : ""}
                          </span>
                        )}
                        <span className="mt-auto pt-2">
                          <span className="inline-block rounded-md border border-border px-2 py-0.5 text-foreground">
                            {statusLabel(u.status)}
                          </span>
                        </span>
                      </div>
                    </Card>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>
    </AppShell>
  )
}
