import { inArray } from "drizzle-orm"
import { requireDashboard } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { db } from "@/lib/db"
import { user as userTable } from "@/lib/db/schema"
import { getSiteOptions } from "@/lib/registers"
import { getAssignableOwners } from "@/lib/data"
import {
  CHAIR_TERMS,
  FOLLOW_UP_OWNERS,
  HIRE_FIELD_LABEL,
  PIPELINE_STAGES,
  SENDER,
  allowedNextStages,
  isApprover,
  missingHireFields,
  planCrawlLoad,
  renderOutreach,
  type HireDetails,
} from "@/lib/recruitment/pipeline-shared"
import { loadPipeline, pipelineWriteBlock } from "@/lib/recruitment/store"
import { HireOnboardingForm, PipelineCandidateActions } from "@/components/recruitment/pipeline-candidate-actions"

export const metadata = { title: "Barber contact pipeline" }

const CRAWL_21_DEC = ["Rowan Stancer", "Sam's Mobile", "Trimz by Kenzo"].map((name) => ({
  name, handle: null, channel: null, location: null, sourceCrawlDate: "2026-12-21", workLiked: null, shop: null,
}))

const EMPTY_HIRE: HireDetails = {
  jobRole: null, siteId: null, managerUserId: null, email: null, emergencyContactName: null,
  emergencyContactPhone: null, startDate: null, employmentType: null, barberSplitPct: null, careerPath: null,
}

export default async function PipelinePage() {
  const viewer = await requireDashboard()
  const [{ candidates, migrated }, block, sites, owners, ownerRows] = await Promise.all([
    loadPipeline(),
    pipelineWriteBlock(),
    getSiteOptions(),
    getAssignableOwners(),
    db.select({ id: userTable.id, name: userTable.name, email: userTable.email }).from(userTable)
      .where(inArray(userTable.email, FOLLOW_UP_OWNERS.map((o) => o.email))),
  ])
  const ownerName = new Map(ownerRows.map((o) => [o.id, o.name]))
  const counts = PIPELINE_STAGES.map((s) => ({ stage: s, n: candidates.filter((c) => c.stage === s).length }))
  const sample = renderOutreach({ name: "[name]", workLiked: "[specific work liked]", shop: "[shop]", channel: "[channel]" })
  const crawlPlan = planCrawlLoad(CRAWL_21_DEC, candidates)
  const managers = owners.map((o) => ({ id: o.id, name: o.name }))

  return (
    <AppShell user={viewer}>
      <PageHeader
        meta="People & HR"
        title="Barber contact pipeline"
        subtitle={`Outreach from ${SENDER.name} (${SENDER.title}); follow-up by ${FOLLOW_UP_OWNERS.map((o) => o.name).join(" and ")}. Nothing is sent from this app — a message can only be marked sent once Martin has approved that exact recipient and text.`}
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {block && (
          <p role="status" className="rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed">
            {block}
          </p>
        )}

        <section aria-labelledby="stages" className="flex flex-col gap-3">
          <h2 id="stages" className="text-lg font-semibold">Stages</h2>
          <ul className="flex flex-wrap gap-2">
            {counts.map((c) => (
              <li key={c.stage} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                <span>{c.stage}</span>
                <span className="font-semibold tabular-nums">{c.n}</span>
              </li>
            ))}
          </ul>
          {!migrated && (
            <p className="text-sm leading-relaxed text-muted-foreground">
              Read-only view of the existing recruitment list: legacy &quot;Contacted&quot; is shown as Connected. No row has been changed or deleted.
            </p>
          )}
        </section>

        <section aria-labelledby="candidates" className="flex flex-col gap-3">
          <h2 id="candidates" className="text-lg font-semibold">Candidates ({candidates.length})</h2>
          <ul className="flex flex-col gap-3">
            {candidates.map((c) => {
              const missing = [
                !c.handle && "handle",
                !c.channel && "channel",
                !c.location && "location",
                !c.workLiked && "specific work liked",
                !c.ownerUserId && "owner",
              ].filter(Boolean) as string[]
              return (
                <li key={c.id} className="flex flex-col gap-3 rounded-md border border-border p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-semibold">{c.name}</h3>
                    <span className="text-sm">
                      {c.stage}
                      <span className="text-muted-foreground"> · legacy {c.legacyStage}/{c.legacyStatus}</span>
                    </span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                    <dt className="text-muted-foreground">Handle</dt><dd>{c.handle ?? "—"}</dd>
                    <dt className="text-muted-foreground">Channel</dt><dd>{c.channel ?? "—"}</dd>
                    <dt className="text-muted-foreground">Location</dt><dd>{c.location ?? "—"}</dd>
                    <dt className="text-muted-foreground">Crawl date</dt><dd>{c.sourceCrawlDate ?? "—"}</dd>
                    <dt className="text-muted-foreground">Owner</dt><dd>{c.ownerUserId ? ownerName.get(c.ownerUserId) ?? "Other" : "—"}</dd>
                    <dt className="text-muted-foreground">First contact</dt><dd>{c.contactedOn ?? "—"}</dd>
                  </dl>
                  {c.notes && <p className="text-sm leading-relaxed">{c.notes}</p>}
                  {c.mappingNote && <p className="text-sm text-muted-foreground">{c.mappingNote}</p>}
                  {missing.length > 0 && (
                    <p className="text-sm text-destructive">Missing: {missing.join(", ")}</p>
                  )}
                  <PipelineCandidateActions
                    candidateId={c.id}
                    stage={c.stage}
                    nextStages={allowedNextStages(c.stage)}
                    canApprove={isApprover(viewer.email)}
                  />
                  {c.stage === "Hired" && !c.personnelBarberId && (
                    <HireOnboardingForm candidateId={c.id} sites={sites} managers={managers} />
                  )}
                </li>
              )
            })}
          </ul>
        </section>

        <section aria-labelledby="template" className="flex flex-col gap-3">
          <h2 id="template" className="text-lg font-semibold">Outreach template</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Personalised per candidate with name, specific work liked, shop and channel. Terms are Martin&apos;s chair terms, word for word.
          </p>
          {sample.ok && (
            <pre className="whitespace-pre-wrap rounded-md border border-border bg-muted p-4 font-sans text-sm leading-relaxed">
              {sample.text}
            </pre>
          )}
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {CHAIR_TERMS.map((t) => <li key={t}>{t}</li>)}
          </ul>
        </section>

        <section aria-labelledby="hired" className="flex flex-col gap-3">
          <h2 id="hired" className="text-lg font-semibold">When someone is Hired</h2>
          <p className="text-sm leading-relaxed">
            HR captures these fields and starts an inactive personnel record. Anything not entered is flagged, never filled in:
          </p>
          <p className="text-sm text-muted-foreground">
            {missingHireFields(EMPTY_HIRE).map((k) => HIRE_FIELD_LABEL[k]).join(" · ")} (plus barber split % for self-employed)
          </p>
        </section>

        <section aria-labelledby="crawl" className="flex flex-col gap-3">
          <h2 id="crawl" className="text-lg font-semibold">21 Dec crawl — load plan (not loaded)</h2>
          <ul className="flex flex-col gap-2 text-sm">
            {crawlPlan.map((r) => (
              <li key={r.name} className="rounded-md border border-border px-3 py-2">
                <span className="font-medium">{r.name}</span> — {r.action === "insert" ? `would be added at ${r.stage}` : "duplicate, would be skipped"}; missing {r.missing.join(", ")}; not messageable until Martin approves.
              </li>
            ))}
          </ul>
        </section>
      </div>
    </AppShell>
  )
}
