import { requireUser } from "@/lib/access"
import { loadMuseInputs } from "@/lib/muse/inputs"
import type { MuseResult } from "@/lib/muse/muse"
import { fallbackNarrative, type NarrativeKind } from "@/lib/muse/narrative-shared"
import { PROMPT_VERSION } from "@/lib/muse/prompts-shared"
import { DISABLED_MESSAGE, ROLE_TYPES, narrativeDiff } from "@/lib/muse/intake-shared"
import type { DraftRecord } from "@/lib/muse/intake-store-shared"
import { intakeAvailability, intakeStore, roleFor } from "@/lib/muse/intake-server"
import { IntakePanel, type DraftView } from "@/components/muse/intake-panel"
import { rankRaidFocus, reviewProposal, socialFunnel } from "@/lib/muse/loop-shared"
import { FeedsFrame, Section } from "@/components/feeds/frame"
import { NarrativeCard } from "@/components/muse/narrative-card"
import { loadBoardReportRecords } from "@/lib/muse/distribution"
import { distributionLine, factPackNote, narrativeDistribution } from "@/lib/muse/distribution-shared"
import { FactTable } from "@/components/muse/fact-table"

export const metadata = { title: "Muse analysis (preview)" }
export const dynamic = "force-dynamic"

export default async function MusePage() {
  const user = await requireUser()
  const allowed = user.canViewDashboard
  if (!allowed)
    return <FeedsFrame user={user} allowed={false} title="Muse analysis">{null}</FeedsFrame>

  const inputs = await loadMuseInputs()
  const { pack, owners, openItems } = inputs
  const todayISO = new Date().toISOString().slice(0, 10)
  // No model is called here. An approved Muse intake submission replaces the
  // deterministic summary; otherwise the summary is shown.
  const store = await intakeStore()
  const availability = await intakeAvailability()
  const [approvedCoo, approvedCeo, storedTokens, storedDrafts, storedRegister, storedAudit] = store
    ? await Promise.all([
        store.approvedNarrative(pack.weekEnding, "coo"),
        store.approvedNarrative(pack.weekEnding, "ceo"),
        store.listTokens(user.isOwner ? undefined : user.id, 10),
        store.listDrafts(undefined, 20),
        store.register(),
        store.auditEvents(30),
      ])
    : [null, null, [], [], [], []]
  const role = roleFor(user)
  const boardReports = await loadBoardReportRecords([pack.weekEnding, ...storedDrafts.map((d) => d.weekEnding)])
  const distributionOf = (d: Pick<DraftRecord, "type" | "weekEnding">) =>
    d.type === "coo" || d.type === "ceo" ? narrativeDistribution(d.type, d.weekEnding, boardReports.get(d.weekEnding)) : null
  const noteFor = (d: DraftRecord) =>
    factPackNote({
      submissionWeek: d.weekEnding,
      submissionHash: d.factPackHash,
      currentWeek: pack.weekEnding,
      currentHash: pack.hash,
      distributed: distributionOf(d) !== null,
    })
  const view = (kind: NarrativeKind): { result: MuseResult; provenance?: string } => {
    const approved = kind === "coo" ? approvedCoo : approvedCeo
    const dist = approved ? distributionOf(approved) : null
    const note = approved ? noteFor(approved) : null
    return {
      result: {
        kind,
        mode: approved ? "muse" : "fallback",
        fallbackReason: "disabled",
        narrative: approved?.payload.narrative ?? fallbackNarrative(pack, kind),
        modelId: null,
        promptVersion: approved?.promptVersion ?? PROMPT_VERSION,
        factPackVersion: approved?.factPackVersion ?? pack.version,
        factPackHash: approved?.factPackHash ?? pack.hash,
        correlationId: "",
      },
      provenance: approved
        ? [
            dist ? distributionLine(dist, approved.decidedAt) : null,
            `Submitted via Muse (${approved.muse.name}) by ${approved.submittedBy.name} · approved by ${approved.decidedBy?.name ?? "leadership"} · fact pack ${approved.factPackVersion} ${approved.factPackHash.slice(0, 12)}`,
            note,
          ]
            .filter(Boolean)
            .join(" · ")
        : undefined,
    }
  }
  const cooView = view("coo")
  const ceoView = view("ceo")
  const coo = cooView.result
  const ceo = ceoView.result
  const nowMs = Date.now()
  const toDraftView = (d: DraftRecord): DraftView => {
    const p = d.payload
    return {
      id: d.id,
      type: d.type,
      status: d.status,
      submittedBy: d.submittedBy.name,
      via: d.submittedBy.via,
      muse: d.muse.name,
      createdAt: d.createdAt,
      decidedBy: d.decidedBy?.name ?? null,
      factNote: noteFor(d),
      distribution: (() => {
        const dist = distributionOf(d)
        return dist ? distributionLine(dist, d.status === "approved" ? d.decidedAt : null) : null
      })(),
      checks: d.checks,
      citedFacts: d.citedFacts,
      headline: p.narrative?.headline.text ?? null,
      diff: p.narrative && (d.type === "coo" || d.type === "ceo") && d.factPackHash === pack.hash ? narrativeDiff(p.narrative, pack, d.type) : null,
      actions: (p.narrative?.actions ?? p.actions ?? []).map((a) => ({ title: a.title, owner: a.owner, dueDate: a.dueDate })),
      raid: (p.raid ?? []).map((r) => ({ ref: r.ref, reason: r.reason.text })),
      social: (p.social ?? []).map((c) => ({ text: c.text, attribution: c.attribution })),
    }
  }
  const tokens = storedTokens.map((t) => ({
    id: t.id,
    createdAt: t.createdAt,
    expiresAt: t.expiresAt,
    status: (t.revokedAt ? "revoked" : t.usedAt ? "used" : Date.parse(t.expiresAt) <= nowMs ? "expired" : "active") as "active" | "used" | "revoked" | "expired",
  }))
  const reviewsFor = (r: typeof coo) =>
    r.narrative.actions.map((a) => reviewProposal(a, { pack, open: openItems, approvedBy: null }))
  const focus = rankRaidFocus(inputs.raidFocus)
  const funnel = socialFunnel(pack)
  const failedSources = inputs.sources.filter((s) => !s.ok)

  return (
    <FeedsFrame
      user={user}
      allowed
      title="Muse analysis"
      subtitle={`Preview · week ending ${pack.weekEnding} · every claim cites a fact below`}
    >
      <div className="flex flex-col gap-6">
        <Section title="Data coverage" description="What Muse could see this week. Missing data is reported, never assumed.">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-foreground">
            <span>{pack.coverage.present} of {pack.coverage.total} facts have data</span>
            <span>{pack.coverage.missing} missing</span>
            <span>{pack.coverage.stale} stale</span>
          </div>
          {failedSources.length > 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Could not load: {failedSources.map((s) => s.source).join(", ")}.
            </p>
          )}
        </Section>

        <div className="grid gap-6 xl:grid-cols-2">
          <NarrativeCard title="COO narrative" result={coo} reviews={reviewsFor(coo)} provenance={cooView.provenance} />
          <NarrativeCard title="CEO narrative" result={ceo} reviews={reviewsFor(ceo)} provenance={ceoView.provenance} />
        </div>

        <Section
          title="Muse intake"
          description="Muse runs outside the app. Export the signed fact pack, let Muse write the analysis, then submit it here. Every submission is validated against the exact fact pack and stays a draft until a leader approves it."
        >
          <IntakePanel
            enabled={availability.enabled}
            disabledMessage={DISABLED_MESSAGE}
            roleLabel={role === "ceo" ? "CEO" : role === "coo" ? "COO" : "leadership"}
            allowedTypes={ROLE_TYPES[role]}
            tokens={tokens}
            drafts={storedDrafts.map(toDraftView)}
            register={storedRegister.map((r) => ({ id: r.id, title: r.action.title, owner: r.action.owner, dueDate: r.action.dueDate, approvedBy: r.approvedBy }))}
            audit={storedAudit.map((a) => ({ id: a.id, at: a.at, kind: a.kind, codes: a.codes }))}
          />
        </Section>

        <Section title="RAID focus" description="Ranked by exposure, age and dependencies. Empty when nothing needs attention.">
          {focus.length === 0 ? (
            <p className="text-sm text-muted-foreground">No RAID items need focus this week.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm text-foreground">
              {focus.map((i) => (
                <li key={i.ref}>
                  <span className="font-mono text-xs text-muted-foreground">{i.ref}</span> {i.title}
                  <span className="text-muted-foreground"> · {i.ageDays} days open · {i.dependents} dependent</span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Social to bookings funnel" description={funnel.reason}>
          <ol className="flex flex-wrap gap-2 text-sm">
            {funnel.stages.map((s) => (
              <li key={s.key} className="rounded-md border border-border px-3 py-2">
                <span className="block text-xs text-muted-foreground">{s.label}</span>
                <span className="tabular-nums text-foreground">{s.value === null ? "No data" : s.value.toLocaleString("en-GB")}</span>
              </li>
            ))}
          </ol>
        </Section>

        <Section title="Fact pack" description={`${pack.version} · hash ${pack.hash.slice(0, 12)}`}>
          <FactTable facts={pack.facts} />
        </Section>
      </div>
    </FeedsFrame>
  )
}
