import Link from "next/link"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { buttonVariants } from "@/components/ui/button"
import { ContentUploader } from "@/components/content-upload/content-uploader"
import { resolveBarberForUser } from "@/lib/team"
import {
  CONTENT_QUEUE_HREF,
  CONTENT_QUEUE_LABEL,
  CONTENT_UPLOAD_LABEL,
  canViewContentQueue,
  defaultLocationForSite,
  fmtBytes,
  fmtLondonDateTime,
  locationLabel,
  parseSourceParams,
  sourceLabel,
  statusLabel,
} from "@/lib/content-upload-shared"
import {
  contentUploadSchemaReady,
  contentWriteBlock,
  listMyUploads,
  ownerPrefixForUser,
  resolveContentSource,
} from "@/lib/content-upload"
import { fmtDate } from "@/lib/format"

export const dynamic = "force-dynamic"
export const metadata = { title: "Upload content" }

export default async function ContentUploadPage({
  searchParams,
}: {
  searchParams: Promise<{ source?: string; id?: string }>
}) {
  const user = await requireUser()
  const sp = await searchParams
  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
  const parsed = parseSourceParams(sp.source, sp.id)
  const source = parsed ? await resolveContentSource(parsed.kind, parsed.id, barber?.id ?? null) : null
  const sourceMissing = parsed != null && source == null

  const lockedLocation = source?.siteId != null ? defaultLocationForSite(source.siteId) : null
  const defaultLocation = lockedLocation ?? defaultLocationForSite(barber?.siteId ?? null)
  const blockedReason = sourceMissing
    ? "That submission isn't yours or no longer exists, so a photo can't be linked to it. Use Upload content without a link instead."
    : await contentWriteBlock()
  const mine = (await contentUploadSchemaReady()) ? await listMyUploads(user.id) : []
  const skipHref = source ? (source.kind === "takings-line" ? "/today" : "/team/declarations") : null

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Content"
        title={CONTENT_UPLOAD_LABEL}
        subtitle="Send photos and videos of your work here instead of your own Google Photos or Drive. Files are private to the team."
      />
      <div className="grid grid-cols-1 gap-4 px-5 py-6 lg:grid-cols-5 md:px-8">
        <Card className="flex flex-col gap-4 p-5 lg:col-span-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-semibold text-foreground">New upload</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Uploading as <span className="font-medium text-foreground">{user.name || user.email}</span>.
            </p>
            {source && (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {source.summary} on {fmtDate(source.serviceDate)}
              </p>
            )}
          </div>
          <ContentUploader
            prefix={ownerPrefixForUser(user.id)}
            defaultLocation={defaultLocation}
            defaultNote={source?.service ?? null}
            source={
              source
                ? { kind: source.kind, id: source.id, label: sourceLabel(source.kind, source.id) ?? "", locked: lockedLocation }
                : null
            }
            blockedReason={blockedReason}
            skipHref={skipHref}
          />
        </Card>

        <Card className="flex flex-col gap-3 p-5 lg:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-foreground">Your recent uploads</h2>
            {canViewContentQueue(user.email) && (
              <Link href={CONTENT_QUEUE_HREF} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {CONTENT_QUEUE_LABEL}
              </Link>
            )}
          </div>
          {mine.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing uploaded yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {mine.map((u) => (
                <li key={u.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-foreground">{u.fileName}</span>
                    <span className="text-xs text-muted-foreground">
                      {locationLabel(u.location)} · {fmtLondonDateTime(u.uploadedAt)} · {fmtBytes(u.sizeBytes)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs text-muted-foreground">{statusLabel(u.status)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </AppShell>
  )
}
