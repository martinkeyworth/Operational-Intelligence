import type { MuseResult } from "@/lib/muse/muse"
import type { Claim, ProposedAction } from "@/lib/muse/narrative-shared"
import type { ProposalReview } from "@/lib/muse/loop-shared"
import { ANALYSIS_UNAVAILABLE } from "@/lib/muse/sanitize-shared"

function Cites({ ids }: { ids: string[] }) {
  return (
    <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
      {ids.map((id) => (
        <a key={id} href={`#${id}`} className="rounded border border-border bg-muted px-1 font-mono text-xs text-muted-foreground hover:text-foreground">
          {id}
        </a>
      ))}
    </span>
  )
}

function ClaimList({ title, claims, empty }: { title: string; claims: Claim[]; empty: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {claims.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {claims.map((c, i) => (
            <li key={i} className="text-sm leading-relaxed text-foreground">
              {c.text}
              <Cites ids={c.factIds} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const REVIEW_LABEL: Record<Exclude<ProposalReview, { ok: true }>["reason"], string> = {
  "not-approved": "Awaiting human approval",
  duplicate: "Duplicate of an open item",
  "missing-baseline": "Baseline has no data",
  "unknown-metric": "Success metric not found",
}

function ActionRow({ a, review }: { a: ProposedAction; review: ProposalReview }) {
  return (
    <li className="flex flex-col gap-1 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{a.title}</span>
        <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
          {review.ok ? "Ready to add" : `${REVIEW_LABEL[review.reason]}${review.reason === "duplicate" ? ` (${review.detail})` : ""}`}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{a.expectedImpact}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground md:grid-cols-4">
        <div><dt className="inline">Owner: </dt><dd className="inline text-foreground">{a.owner}</dd></div>
        <div><dt className="inline">Due: </dt><dd className="inline text-foreground">{a.dueDate}</dd></div>
        <div><dt className="inline">Review: </dt><dd className="inline text-foreground">{a.reviewDate}</dd></div>
        <div><dt className="inline">Effort: </dt><dd className="inline text-foreground">{a.effort}</dd></div>
        <div><dt className="inline">Baseline: </dt><dd className="inline font-mono text-foreground">{a.baselineFactId}</dd></div>
        <div><dt className="inline">Success metric: </dt><dd className="inline font-mono text-foreground">{a.successMetricFactId}</dd></div>
      </dl>
    </li>
  )
}

export function NarrativeCard({
  title,
  result,
  reviews,
  provenance,
}: {
  title: string
  result: MuseResult
  reviews: ProposalReview[]
  /** Set when the narrative is an approved Muse intake submission. */
  provenance?: string
}) {
  const n = result.narrative
  const isMuse = result.mode === "muse"
  return (
    <section className="flex flex-col gap-5 rounded-lg border border-border bg-card p-5">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <span
            className={`rounded-full border px-2 py-0.5 text-xs font-medium ${isMuse ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-muted text-muted-foreground"}`}
          >
            {isMuse ? (provenance ? "Muse narrative (approved)" : "Muse narrative (validated)") : "Deterministic summary"}
          </span>
        </div>
        {provenance && <p className="text-xs text-muted-foreground">{provenance}</p>}
        {!isMuse && result.fallbackReason !== "disabled" && (
          <p className="text-sm text-muted-foreground">
            {ANALYSIS_UNAVAILABLE} Showing the hard-data summary instead. Reference {result.correlationId}.
          </p>
        )}
        <p className="text-sm font-medium leading-relaxed text-foreground">
          {n.headline.text}
          <Cites ids={n.headline.factIds} />
        </p>
      </header>

      <ClaimList title="Hard facts" claims={n.hardFacts} empty="No facts available." />
      <ClaimList title="Drivers" claims={n.drivers} empty="No drivers identified from the data." />
      <ClaimList title="Contradictions and unknowns" claims={[...n.contradictions, ...n.unknowns]} empty="None." />
      <ClaimList title="Decisions needed" claims={n.decisions} empty="No decisions raised." />

      <div className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Proposed actions</h3>
        {n.actions.length === 0 ? (
          <p className="text-sm text-muted-foreground">No actions proposed this week.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {n.actions.map((a, i) => (
              <ActionRow key={i} a={a} review={reviews[i]} />
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">Nothing enters the register until a person approves it.</p>
      </div>

      <footer className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3 font-mono text-xs text-muted-foreground">
        <span>model {result.modelId ?? "none (no AI call)"}</span>
        <span>{result.promptVersion}</span>
        <span>{result.factPackVersion}</span>
        <span>hash {result.factPackHash.slice(0, 12)}</span>
      </footer>
    </section>
  )
}
