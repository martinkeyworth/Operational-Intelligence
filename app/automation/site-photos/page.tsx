import { requireUser, getManagedSiteIds } from "@/lib/access"
import { isHr, isCoo, canReviewSiteStandards } from "@/lib/ownership-shared"
import { getSitePhotoWeeks, londonToday } from "@/lib/automation"
import { MAX_PHOTOS_PER_WEEK, PHOTO_MIMES } from "@/lib/site-photos-shared"
import { addDays } from "@/lib/weekly-close-shared"
import { weekEndingFor } from "@/lib/rota-shared"
import { AutomationFrame, Section, Pill, Empty, fmtDate, inputCls } from "@/components/automation/frame"
import { ActionForm } from "@/components/automation/action-form"
import { uploadSitePhotos, deleteSitePhoto, reviewSiteWeek } from "../actions"

export const metadata = { title: "Site standards photos" }

const TONE = { missing: "bad", late: "warn", submitted: "muted", accepted: "good", rejected: "bad" } as const

export default async function SitePhotosPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const user = await requireUser()
  const hr = isHr(user)
  const coo = isCoo(user)
  const managed = await getManagedSiteIds(user)
  const allowed = hr || coo || managed.length > 0
  const today = londonToday()
  const { week } = await searchParams
  const weekEnding = week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? weekEndingFor(week) : weekEndingFor(addDays(today, -1))
  const data = allowed ? await getSitePhotoWeeks(hr || coo ? "all" : managed, weekEnding, today) : { ready: false, rows: [] }

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Site standards photos"
      subtitle={`Item 9. Week ending ${fmtDate(weekEnding)}. Site managers upload; Cosmin or HR accept or reject. Photos are visible only to HR, Cosmin and that site's manager.`}
      reason="Site photos are for site managers, Cosmin and HR."
    >
      <form className="flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col gap-1"><span>Week ending</span><input type="date" name="week" defaultValue={weekEnding} className={inputCls} /></label>
        <button className="h-9 rounded-md border border-border px-3 hover:bg-muted">Show</button>
      </form>
      {data.rows.length === 0 ? <Empty>No sites.</Empty> : (
        <ul className="flex flex-col gap-4">
          {data.rows.map((s) => (
            <li key={s.siteId} className="flex flex-col gap-3 rounded-md border border-border bg-card p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{s.siteName}</span>
                <Pill tone={TONE[s.state]}>{s.state}</Pill>
                <span className="text-muted-foreground">
                  Standards check {s.checkSubmittedAt ? `submitted ${fmtDate(s.checkSubmittedAt)}` : "not submitted"}{s.failedCount ? ` · ${s.failedCount} failed` : ""} · {s.photos.length} photo{s.photos.length === 1 ? "" : "s"}
                </span>
              </div>
              {s.photos.length > 0 && (
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                  {s.photos.map((p) => (
                    <li key={p.id} className="flex flex-col gap-1">
                      <a href={`/api/automation/photos/${p.id}`} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element -- private, auth-gated route */}
                        <img src={`/api/automation/photos/${p.id}`} alt={`${s.siteName} standards photo uploaded by ${p.uploadedByName}`} className="aspect-square w-full rounded-md border border-border object-cover" />
                      </a>
                      <span className="text-xs text-muted-foreground">{p.uploadedByName} · {fmtDate(p.uploadedAt)}</span>
                      {(hr || managed.includes(s.siteId)) && !s.review && (
                        <ActionForm action={deleteSitePhoto} label="Remove" variant="outline">
                          <input type="hidden" name="id" value={p.id} />
                        </ActionForm>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {s.review && <p>{s.review.status} by {s.review.reviewedByName} {fmtDate(s.review.reviewedAt)}{s.review.reason ? ` · ${s.review.reason}` : ""}</p>}
              <div className="grid gap-3 md:grid-cols-2">
                {(hr || managed.includes(s.siteId)) && s.review?.status !== "accepted" && (
                  <ActionForm action={uploadSitePhotos} label="Upload photos" encType="multipart/form-data">
                    <input type="hidden" name="siteId" value={s.siteId} />
                    <input type="hidden" name="weekEnding" value={weekEnding} />
                    <input name="photos" type="file" accept={PHOTO_MIMES.join(",")} multiple required className="text-sm" />
                    <input name="itemKey" placeholder="Area (optional, e.g. front of house)" className={inputCls} />
                    <span className="text-xs text-muted-foreground">Up to {MAX_PHOTOS_PER_WEEK} per week, 5MB each.</span>
                  </ActionForm>
                )}
                {canReviewSiteStandards(user) && s.photos.length > 0 && !s.review && (
                  <ActionForm action={reviewSiteWeek} label="Record review">
                    <input type="hidden" name="siteId" value={s.siteId} />
                    <input type="hidden" name="weekEnding" value={weekEnding} />
                    <select name="status" className={inputCls}><option value="accepted">Accept</option><option value="rejected">Reject</option></select>
                    <input name="reason" placeholder="Reason (required to reject)" className={inputCls} />
                  </ActionForm>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Section title="History" description="Pick an earlier week above to see that week's photos and review." >
        <span className="sr-only">History is browsed by week.</span>
      </Section>
    </AutomationFrame>
  )
}
