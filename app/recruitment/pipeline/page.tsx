import { inArray } from "drizzle-orm"
import { requireDashboard } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { db } from "@/lib/db"
import { user as userTable } from "@/lib/db/schema"
import { getSiteOptions } from "@/lib/registers"
import { getAssignableOwners } from "@/lib/data"
import {
  APPROVER,
  CANDIDATE_TYPES,
  CANDIDATE_TYPE_LABEL,
  CHAIR_TERMS,
  CRAWL_21_DEC_SHOPS,
  CRAWL_21_DEC_TRAINEES,
  FOLLOW_UP_OWNERS,
  HIRE_FIELD_LABEL,
  MAILBOXES,
  PIPELINE_STAGES,
  allowedNextStages,
  isApprover,
  missingHireFields,
  planCrawlLoad,
  renderOutreach,
  routeOutreach,
  type HireDetails,
} from "@/lib/recruitment/pipeline-shared"
import { loadPipeline, pipelineWriteBlock } from "@/lib/recruitment/store"
import { HireOnboardingForm, PipelineCandidateActions } from "@/components/recruitment/pipeline-candidate-actions"
import { setCandidateType } from "./actions"

export const metadata = { title: "Barber contact pipeline" }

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
  const samples = CANDIDATE_TYPES.map((t) => ({
    type: t,
    result: renderOutreach({ name: "[name]", workLiked: "[specific work liked]", shop: "[shop]", channel: "[channel]" }, t),
  }))
  const canSetType = viewer.isOwner || viewer.isHrLead
  const crawlPlan = planCrawlLoad([...CRAWL_21_DEC_SHOPS, ...CRAWL_21_DEC_TRAINEES], candidates)
  const managers = owners.map((o) => ({ id: o.id, name: o.name }))

  return (
    <AppShell user={viewer}>
      <PageHeader
        meta="People & HR"
        title="Barber contact pipeline"
        subtitle={`Outreach goes from a functional mailbox chosen by candidate type: ${MAILBOXES.hr.address} (replies to ${MAILBOXES.hr.replyOwners.map((o) => o.name).join(" and ")}) or ${MAILBOXES.training.address} (replies to ${MAILBOXES.training.replyOwners.map((o) => o.name).join(", ")}). Nothing is sent from this app — a message can only be marked sent once ${APPROVER.name} (${APPROVER.title}) has approved that exact recipient, mailbox and text.`}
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
                !c.candidateType && "candidate type",
              ].filter(Boolean) as string[]
              const route = routeOutreach(c.candidateType)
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
                    <dt className="text-muted-foreground">Type</dt>
                    <dd>{c.candidateType ? CANDIDATE_TYPE_LABEL[c.candidateType] : "Not set"}</dd>
                    <dt className="text-muted-foreground">From mailbox</dt>
                    <dd className="break-all">{route ? route.fromAddress : "Not chosen — set type"}</dd>
                    <dt className="text-muted-foreground">Replies go to</dt>
                    <dd>{route ? `${route.replyFunction}: ${route.replyOwners.map((o) => o.name).join(", ")}` : "—"}</dd>
                  </dl>
                  {canSetType && (
                    <form action={setCandidateType} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="candidateId" value={c.id} />
                      <label className="flex flex-col gap-1 text-sm">
                        <span className="text-muted-foreground">Candidate type</span>
                        <select
                          name="candidateType"
                          defaultValue={c.candidateType ?? ""}
                          className="rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                        >
                          <option value="">Not set</option>
                          {CANDIDATE_TYPES.map((t) => (
                            <option key={t} value={t}>{CANDIDATE_TYPE_LABEL[t]}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="submit"
                        disabled={!!block}
                        className="rounded-md border border-border px-3 py-1.5 text-sm disabled:opacity-50"
                      >
                        Save type
                      </button>
                    </form>
                  )}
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
            Personalised per candidate with name, specific work liked, shop and channel. Terms are Martin&apos;s chair terms, word for word. Martin signs as CEO; the From and Reply-To mailbox follows the candidate type.
          </p>
          <ul className="flex flex-col gap-3">
            {samples.map(({ type, result }) => (
              <li key={type} className="flex flex-col gap-2 rounded-md border border-border p-4">
                <h3 className="font-semibold">{CANDIDATE_TYPE_LABEL[type]}</h3>
                <p className="break-all text-sm text-muted-foreground">
                  From / Reply-To: {result.route?.fromAddress} · replies to {result.route?.replyFunction} (
                  {result.route?.replyOwners.map((o) => o.name).join(", ")})
                </p>
                {result.ok ? (
                  <pre className="whitespace-pre-wrap rounded-md bg-muted p-4 font-sans text-sm leading-relaxed">{result.text}</pre>
                ) : (
                  <p className="text-sm text-destructive">{result.reason}</p>
                )}
              </li>
            ))}
          </ul>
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
          <h2 id="crawl" className="text-lg font-semibold">21 Dec crawls — load plan (not loaded, not contacted)</h2>
          <ul className="flex flex-col gap-2 text-sm">
            {crawlPlan.map((r) => (
              <li key={r.name} className="rounded-md border border-border px-3 py-2">
                <span className="font-medium">{r.name}</span> — {r.action === "insert" ? `would be added at ${r.stage}` : "duplicate, would be skipped"};{" "}
                {r.route
                  ? `${CANDIDATE_TYPE_LABEL[r.candidateType!]}, From ${r.route.fromAddress}, replies to ${r.route.replyOwners.map((o) => o.name).join(" and ")}`
                  : "no From mailbox until a candidate type is set"}
                {r.missing.length > 0 && `; missing ${r.missing.join(", ")}`}; not messageable until Martin approves.
              </li>
            ))}
          </ul>
        </section>
      </div>
    </AppShell>
  )
}
