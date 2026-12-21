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
  weekCommencing,
  weeklyLoopback,
} from "@/lib/recruitment/loopback-shared"
import { liveLoopbackInput } from "@/lib/recruitment/loopback-live-shared"
import { loadLivePipelineRows } from "@/lib/recruitment/loopback-store"
import {
  SEED_MISSING_FIELDS,
  SEED_RECONCILIATION,
} from "@/lib/recruitment/loopback-seed-shared"
import { CANDIDATE_TYPE_LABEL, PIPELINE_STAGES, isApprover } from "@/lib/recruitment/pipeline-shared"
import {
  BARBER_FLAG_THRESHOLDS,
  BOOKSY_ACCESS_NOTE,
  BOOKSY_REFRESH,
  BOOKSY_SITES,
  UTILISATION_RULE,
  UTILISATION_THRESHOLDS,
  fmtMinutes,
  hireCallFor,
  stageSummary,
  type SiteUtilisation,
} from "@/lib/rota/booksy-rota-shared"
import {
  BOOKSY_SNAPSHOT_EXTRACTED,
  BOOKSY_SNAPSHOT_LABEL,
  BOOKSY_SNAPSHOT_METHOD,
  BOOKSY_SNAPSHOT_SOURCE_DATE,
  BOOKSY_SNAPSHOT_WEEK,
  BOOKSY_SNAPSHOT_NEXT_WEEK,
  SNAPSHOT_SITES,
  allBarberUtilisation,
  personRef,
  reconcile,
  snapshotFlags,
  snapshotNextWeekUtilisation,
  snapshotSiteUtilisation,
} from "@/lib/rota/booksy-snapshot-21dec-shared"
import { UTILISATION_FACT_PREFIX, barberUtilisationFactInputs, utilisationFactInputs } from "@/lib/muse/utilisation-facts-shared"

const FLAG_LABEL = {
  "capacity-over-80": "Capacity >80%",
  "low-utilisation": "Low utilisation",
  "cross-site-overlap": "Cross-site overlap",
  "outside-shift": "Outside shift",
  "time-reservations-counted": "Time Reservations counted",
  "over-100": "Over 100% (not capped)",
  "reservation-outside-shift": "Reservation outside shift",
  "reservation-gap": "Time Reservation gap",
  sensitivity: "Sensitivity",
  "next-week-approx": "Approx next week",
  "reconciliation-gap": "Reconciliation gap",
} as const

const BAND_LABEL = {
  missing: "Missing",
  "below-watch": "Below watch",
  watch: "Watch",
  "hire-call": "Call to hire",
} as const

export const metadata = { title: "Pipeline reporting loop-back" }
export const dynamic = "force-dynamic"

const typeLabel = (t: string) => (t === "type-not-set" ? "Type not set" : CANDIDATE_TYPE_LABEL[t as keyof typeof CANDIDATE_TYPE_LABEL])

export default async function LoopbackPage() {
  const user = await requireUser()
  const allowed = user.canViewDashboard
  const seed = liveLoopbackInput(await loadLivePipelineRows())
  const today = new Date().toISOString().slice(0, 10)
  const actions = deriveActions(seed.candidates, seed.events)
  const report = weeklyLoopback({ ...seed, actions, weekCommencing: weekCommencing(today), today })
  const utilisation = SNAPSHOT_SITES.map(snapshotSiteUtilisation)
  const nextWeek = SNAPSHOT_SITES.map(snapshotNextWeekUtilisation)
  const barbers = allBarberUtilisation()
  const flags = snapshotFlags()
  const recon = SNAPSHOT_SITES.map(reconcile)
  const siteName = (id: number) => BOOKSY_SITES.find((s) => s.siteId === id)?.siteName ?? `Site ${id}`
  const hireCalls = utilisation.map((u) => hireCallFor(u, seed.candidates)).filter((a) => a !== null)
  const src = { real: true, reason: "", source: BOOKSY_SNAPSHOT_LABEL, sourceDate: BOOKSY_SNAPSHOT_SOURCE_DATE } as const
  const approxNotes = Object.fromEntries(
    SNAPSHOT_SITES.filter((s) => s.nextWeek.bookedApprox).map((s) => [s.siteId, `approx: ${s.nextWeek.approxNote}`]),
  )
  const pack = buildFactPack(
    [
      ...pipelineFactInputs(report, {
        available: true,
        previewSeed: false,
        reason: "",
      }),
      ...utilisationFactInputs(utilisation, src),
      ...utilisationFactInputs(nextWeek, src, { keySuffix: ".next-week", notes: approxNotes }),
      ...barberUtilisationFactInputs(
        barbers,
        {
          weekCommencing: BOOKSY_SNAPSHOT_WEEK,
          siteName,
          refFor: (r) => personRef(SNAPSHOT_SITES.find((s) => s.siteId === r.siteId)!, r.ref),
        },
        src,
      ),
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
        {`Live pipeline records (${seed.candidates.length} candidates). Utilisation from ${BOOKSY_SNAPSHOT_LABEL} until live Booksy sync is connected. Nothing is sent from this page.`}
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
                  <td className="py-2 pr-4">{r.newCandidates}</td>
                  <td className="py-2 pr-4">{r.movedOn}</td>
                  <td className="py-2 pr-4">{r.hiresLoaded}</td>
                  <td className="py-2">{r.overdueActions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted-foreground">
          Group total {board.groupNew} new · {board.typeNotSet} with type not set (not assigned to an area). Barber-chair candidates appear under both Capacity and People but once in the group total.
        </p>
      </Section>

      {!boardOnly && (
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
              Actions now: {actions.length}. Past due (cadence exceptions): {stalled.length}. Candidates at Connected create no action.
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
        description={`${UTILISATION_RULE} Watch at ${UTILISATION_THRESHOLDS.watchPct}% or more, call to hire at ${UTILISATION_THRESHOLDS.hireCallPct}% or more (${UTILISATION_THRESHOLDS.status}). The shop-wide figure drives the call to hire; per-barber figures are background only.`}
      >
        <p role="status" className="rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
          {`${BOOKSY_SNAPSHOT_LABEL} · source date ${BOOKSY_SNAPSHOT_SOURCE_DATE} (extracted ${BOOKSY_SNAPSHOT_EXTRACTED}) · week totals only, no daily shift times. ${BOOKSY_SNAPSHOT_METHOD}`}
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-medium">Site</th>
                <th className="py-2 pr-4 font-medium">Week</th>
                <th className="py-2 pr-4 font-medium">Booked</th>
                <th className="py-2 pr-4 font-medium">Time Reservations</th>
                <th className="py-2 pr-4 font-medium">Occupied</th>
                <th className="py-2 pr-4 font-medium">Available</th>
                <th className="py-2 pr-4 font-medium">Utilisation</th>
                <th className="py-2 font-medium">Band</th>
              </tr>
            </thead>
            <tbody>
              {[...utilisation, ...nextWeek].map((u) => {
                const site = SNAPSHOT_SITES.find((s) => s.siteId === u.siteId)
                const isNext = u.weekCommencing === BOOKSY_SNAPSHOT_NEXT_WEEK
                const approx = isNext && site?.nextWeek.bookedApprox
                return (
                  <tr key={`${u.siteId}-${u.weekCommencing}`} className="border-t border-border">
                    <td className="py-2 pr-4">{u.siteName}</td>
                    <td className="py-2 pr-4">
                      w/c {u.weekCommencing}
                      {isNext ? " (snapshot, bookings still arriving)" : ""}
                    </td>
                    <td className="py-2 pr-4">
                      {u.bookedHours === null ? "Missing" : `${approx ? "~" : ""}${fmtMinutes(Math.round(u.bookedHours * 60))}`}
                    </td>
                    <td className="py-2 pr-4">
                      {u.reservationHours === null ? "Not extracted" : fmtMinutes(Math.round(u.reservationHours * 60))}
                    </td>
                    <td className="py-2 pr-4">
                      {u.occupiedHours === null ? "Missing" : `${approx ? "~" : ""}${fmtMinutes(Math.round(u.occupiedHours * 60))}`}
                    </td>
                    <td className="py-2 pr-4">{u.availableHours ? fmtMinutes(Math.round(u.availableHours * 60)) : "Missing"}</td>
                    <td className="py-2 pr-4">
                      {u.utilisationPct === null ? "Missing" : `${approx ? "~" : ""}${u.utilisationPct}%`}
                      {u.reservationHours === null && u.utilisationPct !== null ? " (booked only)" : ""}
                    </td>
                    <td className="py-2">{BAND_LABEL[u.band]}</td>
                  </tr>
                )
              })}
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
                
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No site call to hire: {`no site is at ${UTILISATION_THRESHOLDS.hireCallPct}% or more this week. Individual barbers above ${BARBER_FLAG_THRESHOLDS.capacityOverPct}% are shown below as per-barber capacity flags, not as a site hire call.`}
          </p>
        )}
      </Section>

      {(
        <Section
          title={`Per-barber utilisation · ${BOOKSY_SNAPSHOT_LABEL}`}
          description={`(Booked + Time Reservations) ÷ that barber's own available hours, w/c ${BOOKSY_SNAPSHOT_WEEK}. Counted in full, never capped; over 100% is flagged. Background only — never a hire trigger. Per-barber thresholds: capacity flag above ${BARBER_FLAG_THRESHOLDS.capacityOverPct}%, low-utilisation below ${BARBER_FLAG_THRESHOLDS.lowUnderPct}% on ${BARBER_FLAG_THRESHOLDS.lowMinAvailableHours}h+ (${BARBER_FLAG_THRESHOLDS.status}).`}
        >
          {SNAPSHOT_SITES.map((s) => (
            <div key={s.siteId} className="flex flex-col gap-2">
              <h3 className="font-semibold text-foreground">
                {s.siteName} · Booksy profile {s.booksyProfile}
                {s.closedNote ? ` · ${s.closedNote}` : ""}
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Person</th>
                      <th className="py-2 pr-4 font-medium">Available</th>
                      <th className="py-2 pr-4 font-medium">Booked</th>
                      <th className="py-2 pr-4 font-medium">Utilisation</th>
                      <th className="py-2 pr-4 font-medium">Appts</th>
                      <th className="py-2 pr-4 font-medium">Time Reservations</th>
                      <th className="py-2 pr-4 font-medium">Occupied</th>
                      <th className="py-2 pr-4 font-medium">Template</th>
                      <th className="py-2 font-medium">Next week</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.rows.map((r) => {
                      const u = barbers.find((b) => b.siteId === s.siteId && b.ref === r.person)
                      const next = s.nextWeek.barberPct[r.person]
                      return (
                        <tr key={r.person} className="border-t border-border">
                          <td className="py-2 pr-4">
                            {r.name}
                            {r.kind === "non-barber" ? " (not a barber)" : ""}
                          </td>
                          <td className="py-2 pr-4">{fmtMinutes(r.availableMinutes)}</td>
                          <td className="py-2 pr-4">{fmtMinutes(r.bookedMinutes)}</td>
                          <td className="py-2 pr-4">
                            {r.kind === "non-barber" ? "Excluded" : u?.utilisationPct == null ? "No hours" : `${u.utilisationPct}%${u.overHundred ? " (over 100%, not capped)" : ""}`}
                          </td>
                          <td className="py-2 pr-4">{r.appointments}</td>
                          <td className="py-2 pr-4">
                            {r.timeReservationMinutes === null ? "Site total only" : r.timeReservationMinutes ? fmtMinutes(r.timeReservationMinutes) : "—"}
                            {r.kind === "non-barber" && r.timeReservationMinutes ? " (excluded from site)" : ""}
                          </td>
                          <td className="py-2 pr-4">{u ? fmtMinutes(u.occupiedMinutes) : "—"}</td>
                          <td className="py-2 pr-4">
                            {fmtMinutes(r.templateMinutes)}
                            {r.templateNote ? ` (${r.templateNote})` : ""}
                          </td>
                          <td className="py-2">{next === undefined ? "—" : `${next}%`}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-sm text-muted-foreground">
                {(() => {
                  const site = utilisation.find((x) => x.siteId === s.siteId)!
                  return `Shop-wide: ${fmtMinutes(s.stated.bookedMinutes)} booked + ${fmtMinutes(s.timeReservationTotalMinutes)} Time Reservations = ${fmtMinutes(Math.round(site.occupiedHours! * 60))} of ${fmtMinutes(Math.round(site.availableHours * 60))} barber hours = ${site.utilisationPct}%, ${s.stated.appointments} appointments. Old booked-only stated figure ${s.stated.pct}% (of ${fmtMinutes(s.stated.availableMinutes)}).`
                })()}{" "}Next week (booked only, Time Reservations not extracted): {s.nextWeek.bookedApprox ? "~" : ""}{fmtMinutes(s.nextWeek.bookedMinutes)} of {fmtMinutes(s.nextWeek.availableMinutes)} = {s.nextWeek.bookedApprox ? "~" : ""}{s.nextWeek.statedPct}%.
              </p>
            </div>
          ))}
        </Section>
      )}

      {(
        <Section title="Capacity and data flags" description="Per-barber flags and snapshot caveats. None of these creates a site hire call.">
          <ul className="flex flex-col gap-2 text-sm leading-relaxed">
            {flags.map((f, i) => (
              <li key={`${f.kind}-${i}`} className="rounded-md border border-border p-3">
                <span className="font-medium text-foreground">{FLAG_LABEL[f.kind]}</span> — {f.detail}
              </li>
            ))}
          </ul>
          <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
            {recon.map((r) => (
              <li key={r.siteId}>
                Reconciliation {siteName(r.siteId)}: {r.note} Booked rows {fmtMinutes(r.barberRowsBookedMinutes)} vs stated {fmtMinutes(r.statedBookedMinutes)}.
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!boardOnly && (
        <Section title="Team rota from Booksy (design)" description={BOOKSY_ACCESS_NOTE}>
          <ul className="flex flex-col gap-1 text-sm leading-relaxed">
            <li>Source fields: site, staff member, Booksy profile, day of week, available start and end, available hours, last synced at, source snapshot ID.</li>
            <li>Refresh: {BOOKSY_REFRESH.scheduled}; on demand: {BOOKSY_REFRESH.onDemand}. {BOOKSY_REFRESH.status}.</li>
            <li>Conflicts: Booksy wins for barbers; manual entry wins for apprentices; a manager can flag an exception with reason, date and who flagged it. Exceptions never change the Booksy hours.</li>
            <li>The {BOOKSY_SNAPSHOT_LABEL} holds week totals only, so no daily rota is shown here. Daily shift times were not extracted and are not invented.</li>
          </ul>
        </Section>
      )}

      <Section title="Muse fact pack lines" description="Numbers computed in code; each cites its records. Missing stays missing.">
        <ul className="flex flex-col gap-1 font-mono text-xs leading-relaxed">
          {pack.facts
            .filter((f) => isPipelineFact(f) || f.key.startsWith(UTILISATION_FACT_PREFIX))
            .filter((f) => f.key.startsWith(UTILISATION_FACT_PREFIX) || f.missing || (f.actual ?? 0) > 0)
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
