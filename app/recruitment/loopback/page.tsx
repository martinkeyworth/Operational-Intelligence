import { requireUser } from "@/lib/access"
import { FeedsFrame, Section } from "@/components/feeds/frame"
import { buildFactPack } from "@/lib/muse/fact-pack-shared"
import { factLine, isPipelineFact, pipelineFactInputs, validatePipelineFacts } from "@/lib/muse/pipeline-facts-shared"
import {
  ACTION_RULES,
  AREA_LABEL,
  CRAWL_SCHEDULE,
  boardSummary,
  deriveActions,
  stalledExceptions,
  weeklyLoopback,
} from "@/lib/recruitment/loopback-shared"
import {
  PREVIEW_SEED_LABEL,
  PREVIEW_SEED_WEEK,
  SEED_MISSING_FIELDS,
  SEED_RECONCILIATION,
  previewSeed,
} from "@/lib/recruitment/loopback-seed-shared"
import { CANDIDATE_TYPE_LABEL, PIPELINE_STAGES, isApprover } from "@/lib/recruitment/pipeline-shared"
import {
  BOOKSY_ACCESS_NOTE,
  BOOKSY_REFRESH,
  BOOKSY_SITES,
  UTILISATION_THRESHOLDS,
  deriveRota,
  hireCallFor,
  siteUtilisation,
  stageSummary,
} from "@/lib/rota/booksy-rota-shared"
import {
  BOOKSY_MOCK_LABEL,
  BOOKSY_MOCK_LIMITATIONS,
  BOOKSY_MOCK_SYNCED_AT,
  BOOKSY_MOCK_WEEK,
  MOCK_BOOKED_HOURS,
  MOCK_BOOKSY,
  MOCK_EXCEPTIONS,
  MOCK_MANUAL,
  MOCK_STAFF,
} from "@/lib/rota/booksy-mock-shared"
import { UTILISATION_FACT_PREFIX, utilisationFactInputs } from "@/lib/muse/utilisation-facts-shared"

const BAND_LABEL = {
  missing: "Missing",
  "below-watch": "Below watch",
  watch: "Watch",
  "hire-call": "Call to hire",
} as const

export const metadata = { title: "Pipeline reporting loop-back (preview)" }
export const dynamic = "force-dynamic"

const typeLabel = (t: string) => (t === "type-not-set" ? "Type not set" : CANDIDATE_TYPE_LABEL[t as keyof typeof CANDIDATE_TYPE_LABEL])

export default async function LoopbackPage() {
  const user = await requireUser()
  const allowed = user.canViewDashboard
  const isProduction = process.env.VERCEL_ENV === "production"
  const seed = isProduction ? { candidates: [], events: [] } : previewSeed()
  const today = new Date().toISOString().slice(0, 10)
  const actions = deriveActions(seed.candidates, seed.events)
  const report = weeklyLoopback({ ...seed, actions, weekCommencing: PREVIEW_SEED_WEEK, today })
  const rota = isProduction
    ? { days: [], conflicts: [], rejectedExceptions: [] }
    : deriveRota({ staff: MOCK_STAFF, booksy: MOCK_BOOKSY, manual: MOCK_MANUAL, exceptions: MOCK_EXCEPTIONS })
  const utilisation = BOOKSY_SITES.map((s) =>
    siteUtilisation({
      ...s,
      weekCommencing: BOOKSY_MOCK_WEEK,
      days: rota.days,
      bookedHours: isProduction ? null : MOCK_BOOKED_HOURS[s.siteId],
    }),
  )
  const hireCalls = utilisation.map((u) => hireCallFor(u, seed.candidates)).filter((a) => a !== null)
  const pack = buildFactPack(
    [
      ...pipelineFactInputs(report, {
        available: !isProduction,
        previewSeed: !isProduction,
        reason: "pipeline loop-back not live until approved",
      }),
      ...utilisationFactInputs(utilisation, { real: false, reason: "Booksy not connected; preview figures are mock and never cited" }),
    ],
    { weekEnding: "2026-12-26", generatedAt: today },
  )
  const factErrors = validatePipelineFacts(pack)
  const board = boardSummary(report)
  const stalled = stalledExceptions(actions, today)
  const boardOnly = isApprover(user.email)

  return (
    <FeedsFrame
      user={user}
      allowed={allowed}
      title={`Pipeline reporting loop-back · w/c ${report.weekCommencing}`}
      subtitle="Crawl and pipeline figures per functional area, counted from pipeline records. Movement is shown next to overdue owner actions."
    >
      <p role="status" className="rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
        {isProduction
          ? "Not live. This view is waiting for approval of the pipeline (Luke + Cosmin) and then the loop-back (Martin). Every figure shows as missing."
          : `${PREVIEW_SEED_LABEL}: the already-reported 21 Dec 2026 crawl list only (8 people). Not production data, not loaded, nobody contacted.`}
      </p>

      <Section title="Board summary" description="Counts only. Martin sees this summary; actions go to the area owners.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-medium">Area</th>
                <th className="py-2 pr-4 font-medium">Owner</th>
                <th className="py-2 pr-4 font-medium">New</th>
                <th className="py-2 pr-4 font-medium">Moved on</th>
                <th className="py-2 pr-4 font-medium">Hires loaded</th>
                <th className="py-2 font-medium">Actions past due</th>
              </tr>
            </thead>
            <tbody>
              {board.rows.map((r) => (
                <tr key={r.area} className="border-t border-border">
                  <td className="py-2 pr-4">{r.area}</td>
                  <td className="py-2 pr-4">{r.owner}</td>
                  <td className="py-2 pr-4">{isProduction ? "Missing" : r.newCandidates}</td>
                  <td className="py-2 pr-4">{isProduction ? "Missing" : r.movedOn}</td>
                  <td className="py-2 pr-4">{isProduction ? "Missing" : r.hiresLoaded}</td>
                  <td className="py-2">{isProduction ? "Missing" : r.overdueActions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted-foreground">
          Group total {isProduction ? "missing" : board.groupNew} new · {isProduction ? "missing" : board.typeNotSet} with type not set (not assigned to an area). Barber-chair candidates appear under both Capacity and People but once in the group total.
        </p>
      </Section>

      {!boardOnly && !isProduction && (
        <>
          <Section title="By area and type" description="Each count lists the candidate or stage-event IDs it was counted from.">
            <div className="flex flex-col gap-4">
              {report.areas.map((a) => (
                <div key={a.area} className="rounded-md border border-border p-4">
                  <h3 className="font-semibold text-foreground">
                    {AREA_LABEL[a.area]} · {a.owner.name}
                  </h3>
                  <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                    {Object.entries(a.newByType)
                      .filter(([, c]) => c.count > 0)
                      .map(([t, c]) => (
                        <div key={t} className="flex justify-between gap-4">
                          <dt className="text-muted-foreground">New · {typeLabel(t)}</dt>
                          <dd>{c.count}</dd>
                        </div>
                      ))}
                    {PIPELINE_STAGES.map((s) => (
                      <div key={s} className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Moved to {s}</dt>
                        <dd>{a.movements[s].count}</dd>
                      </div>
                    ))}
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Opportunities found by crawl</dt>
                      <dd>{a.opportunitiesFound.count}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Hires loaded to onboarding</dt>
                      <dd>{a.hiresLoaded.count}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Owner actions past due</dt>
                      <dd>{a.overdue.count}</dd>
                    </div>
                  </dl>
                  {a.newCandidates.count > 0 && (
                    <p className="mt-2 text-xs text-muted-foreground">Records: {a.newCandidates.ids.join(", ")}</p>
                  )}
                </div>
              ))}
              <div className="rounded-md border border-border p-4 text-sm">
                <h3 className="font-semibold text-foreground">Type not set · Luke + Cosmin</h3>
                <p className="mt-1 text-muted-foreground">
                  {report.unassigned.newCandidates.count} candidate(s), not counted in any area until a type is set:{" "}
                  {seed.candidates
                    .filter((c) => report.unassigned.newCandidates.ids.includes(c.id))
                    .map((c) => c.name)
                    .join(", ") || "none"}
                </p>
              </div>
            </div>
          </Section>

          <Section title="21 Dec reconciliation" description={SEED_RECONCILIATION.explanation}>
            <ul className="flex flex-col gap-1 text-sm">
              {report.reconciliation.checks.map((c) => (
                <li key={c.label}>
                  {c.ok ? "Ties" : "Does not tie"} — {c.label} ({c.detail})
                </li>
              ))}
              <li>
                By crawl: barbers {report.group.newByCrawl.barbers.count}, training {report.group.newByCrawl.training.count}, apprenticeships{" "}
                {report.group.newByCrawl.apprenticeships.count}
              </li>
            </ul>
            <p className="text-sm text-muted-foreground">Still missing (shown as missing, not guessed): {SEED_MISSING_FIELDS.join("; ")}.</p>
          </Section>

          <Section title="Owner cadence actions" description="Created by a stage movement, addressed to owners only. Never to Martin.">
            <ul className="flex flex-col gap-1 text-sm">
              {(Object.keys(ACTION_RULES) as (keyof typeof ACTION_RULES)[]).map((k) => (
                <li key={k}>
                  {k}: {ACTION_RULES[k].titles.join("; ")} — due {ACTION_RULES[k].dueRule}. hr@ candidates → Luke + Cosmin, training@ → Ravi.
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">
              Actions now: {actions.length}. Past due (cadence exceptions): {stalled.length}. Every seed candidate is at Connected, which creates no action.
            </p>
          </Section>

          <Section title="Crawl intake (design)" description="Not enabled: no secret is set and no route is live.">
            <p className="text-sm leading-relaxed text-foreground">
              Muse crawls each Monday: barbers {CRAWL_SCHEDULE.barbers}, training {CRAWL_SCHEDULE.training}, apprenticeships{" "}
              {CRAWL_SCHEDULE.apprenticeships} (Europe/London). A signed batch (same HMAC as feeds) is deduped by seen.json ID and
              source URL; unsigned or repeated submissions are rejected; crawl, crawl time and week are recorded; accepted rows join
              the pipeline at Connected.
            </p>
          </Section>
        </>
      )}

      <Section
        title="Site utilisation and call to hire"
        description={`Utilisation = booked hours ÷ available Booksy hours for the site and week. Watch at ${UTILISATION_THRESHOLDS.watchPct}% or more, call to hire at ${UTILISATION_THRESHOLDS.hireCallPct}% or more (${UTILISATION_THRESHOLDS.status}).`}
      >
        <p role="status" className="rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
          {isProduction
            ? "Not live. Booksy is not connected, so utilisation is missing."
            : `${BOOKSY_MOCK_LABEL} · w/c ${BOOKSY_MOCK_WEEK} · placeholder staff. This is not a real rota or real bookings.`}
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-medium">Site</th>
                <th className="py-2 pr-4 font-medium">Booked h</th>
                <th className="py-2 pr-4 font-medium">Available h</th>
                <th className="py-2 pr-4 font-medium">Utilisation</th>
                <th className="py-2 font-medium">Band</th>
              </tr>
            </thead>
            <tbody>
              {utilisation.map((u) => (
                <tr key={u.siteId} className="border-t border-border">
                  <td className="py-2 pr-4">{u.siteName}</td>
                  <td className="py-2 pr-4">{u.bookedHours ?? "Missing"}</td>
                  <td className="py-2 pr-4">{u.availableHours || "Missing"}</td>
                  <td className="py-2 pr-4">{u.utilisationPct === null ? "Missing" : `${u.utilisationPct}%`}</td>
                  <td className="py-2">{BAND_LABEL[u.band]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {hireCalls.length > 0 ? (
          <ul className="flex flex-col gap-2 text-sm">
            {hireCalls.map((a) => (
              <li key={a.id} className="rounded-md border border-border p-3 leading-relaxed">
                <span className="font-medium text-foreground">{a.title}</span>
                <br />
                Owners {a.owners.map((o) => o.name).join(" + ")} · due {a.dueOn} ({a.dueRule}) · pipeline: {a.pipeline.openCandidates} open ({a.pipeline.barberChair} barber chair, {a.pipeline.typeNotSet} type not set) — {stageSummary(a.pipeline)}
                {a.pipeline.previewSeed ? " · PREVIEW SEED" : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No site at the call-to-hire level.</p>
        )}
        <p className="text-sm text-muted-foreground">
          Watch sites appear in this report with no action. Apprentice manual hours are left out of available hours because apprentices are not bookable on Booksy (Martin to confirm).
        </p>
      </Section>

      {!boardOnly && !isProduction && (
        <Section title="Team rota from Booksy (design)" description={BOOKSY_ACCESS_NOTE}>
          <ul className="flex flex-col gap-1 text-sm leading-relaxed">
            <li>Source fields: site, staff member, Booksy profile, day of week, available start and end, available hours, last synced at, source snapshot ID.</li>
            <li>Refresh: {BOOKSY_REFRESH.scheduled}; on demand: {BOOKSY_REFRESH.onDemand}. {BOOKSY_REFRESH.status}.</li>
            <li>Conflicts: Booksy wins for barbers; manual entry wins for apprentices; a manager can flag an exception with reason, date and who flagged it. Exceptions never change the Booksy hours.</li>
            <li>Mock snapshot synced {BOOKSY_MOCK_SYNCED_AT}. Limitations: {BOOKSY_MOCK_LIMITATIONS.join(" ")}</li>
          </ul>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-medium">Site</th>
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium">Staff (sample)</th>
                  <th className="py-2 pr-4 font-medium">Hours</th>
                  <th className="py-2 pr-4 font-medium">Source</th>
                  <th className="py-2 font-medium">Exception</th>
                </tr>
              </thead>
              <tbody>
                {rota.days.map((d) => (
                  <tr key={d.sourceRef} className="border-t border-border">
                    <td className="py-2 pr-4">{BOOKSY_SITES.find((s) => s.siteId === d.siteId)?.siteName}</td>
                    <td className="py-2 pr-4">{d.date}</td>
                    <td className="py-2 pr-4">{d.staffName}</td>
                    <td className="py-2 pr-4">
                      {d.start}–{d.end} ({d.hours}h)
                    </td>
                    <td className="py-2 pr-4">{d.source === "booksy" ? "Booksy (mock)" : "Manual"}</td>
                    <td className="py-2">
                      {d.exceptions.map((x) => `${x.reason} — ${x.flaggedBy}, ${x.flaggedOn}`).join("; ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">
            Conflicts: {rota.conflicts.map((c) => c.detail).join("; ") || "none"}.
          </p>
        </Section>
      )}

      <Section title="Muse fact pack lines" description="Numbers computed in code; each cites its records. Missing stays missing.">
        <ul className="flex flex-col gap-1 font-mono text-xs leading-relaxed">
          {pack.facts
            .filter((f) => isPipelineFact(f) || f.key.startsWith(UTILISATION_FACT_PREFIX))
            .filter((f) => f.missing || (f.actual ?? 0) > 0)
            .map((f) => (
              <li key={f.id} className="break-words">
                {factLine(f)}
              </li>
            ))}
        </ul>
        <p className="text-sm text-muted-foreground">
          {pack.coverage.present} present · {pack.coverage.missing} missing · validation {factErrors.length === 0 ? "passed" : factErrors.join("; ")}
        </p>
      </Section>
    </FeedsFrame>
  )
}
