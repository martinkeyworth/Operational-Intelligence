import { requireUser } from "@/lib/access"
import {
  LOOP_EXCEPTION_LABEL,
  PROPOSAL_LABEL,
  canApprove,
  canGeneratePack,
  canImportMinutes,
  canSeeLoop,
  dedupeWarnings,
  editableFields,
  exportPack,
  latestPack,
  loopProof,
  requiredApprover,
  visibleLoopExceptions,
  visibleProposals,
  type LoopWeek,
  type StageStatus,
} from "@/lib/raid/loop-shared"
import { loadLoop } from "@/lib/raid/loop-store"
import { loadMeetingContext } from "@/lib/raid/meeting-page"
import { dayMs, isoDay } from "@/lib/raid/raid-shared"
import { fmtDay, RaidFrame } from "@/components/raid/frame"
import { Section } from "@/components/feeds/frame"
import { GeneratePackForm, ImportMinutesForm, ProposalControls } from "@/components/raid/loop-forms"

export const metadata = { title: "RAID weekly loop" }
export const dynamic = "force-dynamic"

const STAGE_CLS: Record<StageStatus, string> = {
  done: "text-primary",
  late: "text-destructive",
  missing: "text-destructive font-medium",
  pending: "text-muted-foreground",
  upcoming: "text-muted-foreground",
  "n/a": "text-muted-foreground",
}

function Stage({ status, children }: { status: StageStatus; children?: React.ReactNode }) {
  return (
    <td className="px-3 py-2 align-top">
      <span className={`text-sm capitalize ${STAGE_CLS[status]}`}>{status}</span>
      {children && <div className="text-xs text-muted-foreground">{children}</div>}
    </td>
  )
}

function LoopTable({ weeks }: { weeks: LoopWeek[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="bg-muted text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {["Week", "Pack", "Meeting", "Minutes", "Approval", "Carried forward"].map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {weeks.map((w) => (
            <tr key={w.weekOf}>
              <th scope="row" className="px-3 py-2 align-top font-medium text-foreground">
                w/c {fmtDay(w.weekOf)}
                <div className="text-xs font-normal text-muted-foreground">Tue {fmtDay(w.meetingDate)}</div>
              </th>
              <Stage status={w.pack.status}>{w.pack.id && `${w.pack.id} by ${w.pack.by}`}</Stage>
              <Stage status={w.meeting.status}>{w.meeting.heldOn && `Held ${fmtDay(w.meeting.heldOn)}`}</Stage>
              <Stage status={w.minutes.status}>{w.minutes.via.join(", ")}</Stage>
              <Stage status={w.approval.status}>
                {w.approval.approved + w.approval.rejected + w.approval.pending > 0 &&
                  `${w.approval.approved} approved, ${w.approval.rejected} rejected, ${w.approval.pending} pending`}
              </Stage>
              <Stage status={w.carried.status}>{w.carried.missing.length > 0 && `Missing: ${w.carried.missing.join(", ")}`}</Stage>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default async function RaidLoopPage() {
  const user = await requireUser()
  if (!canSeeLoop(user)) return <RaidFrame user={user} allowed={false} title="RAID weekly loop" mode="synthetic">{null}</RaidFrame>
  const now = Date.now()
  const ctx = await loadMeetingContext(now)
  const loop = await loadLoop(ctx.raid.items, ctx.meet.meetings, now)
  const s = loop.state
  const earliest = [...s.packs.map((p) => p.weekOf), ...ctx.meet.meetings.map((m) => m.weekOf)].sort()[0]
  const fromWeek = earliest ?? isoDay(now - 28 * dayMs)
  const weeks = loopProof(s, ctx.meet.meetings, fromWeek, now)
  const exceptions = visibleLoopExceptions(user, weeks)
  const proposals = visibleProposals(user, s)
  const pending = proposals.filter((p) => p.status === "pending")
  const decided = proposals.filter((p) => p.status !== "pending").slice(-20).reverse()
  const current = latestPack(s.packs, ctx.thisWeek)
  const packOptions = [...s.packs].sort((a, b) => (a.weekOf === b.weekOf ? b.version - a.version : a.weekOf < b.weekOf ? 1 : -1)).slice(0, 8)
  const mode: "live" | "synthetic" = ctx.mode === "live" && loop.mode === "live" ? "live" : "synthetic"

  return (
    <RaidFrame
      user={user}
      allowed
      active="/raid/meetings/loop"
      mode={mode}
      title="RAID weekly loop"
      subtitle="Martin's Muse generates the agenda pack, Cosmin chairs on Tuesday, Cosmin's or Mario's Muse submits the minutes, and Cosmin or Martin approves each proposal before anything changes the log."
    >
      <Section title="Loop cadence" description={`Every week from pack to carried-forward actions. Source: ${loop.source}.`}>
        <LoopTable weeks={weeks} />
      </Section>

      {exceptions.length > 0 && (
        <Section title="Loop exceptions" description="Routed to Cosmin and Martin.">
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {exceptions.map((e) => (
              <li key={`${e.weekOf}-${e.kind}`} className="flex flex-col gap-0.5 px-4 py-2 text-sm">
                <span className="font-medium text-foreground">{LOOP_EXCEPTION_LABEL[e.kind]} - w/c {fmtDay(e.weekOf)}</span>
                <span className="text-muted-foreground">{e.detail}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        title="This week's agenda pack"
        description="Generated from the live RAID log with a pack ID and version. Regenerating creates a new version; earlier versions are kept."
      >
        {current ? (
          <div className="flex flex-col gap-2 rounded-md border border-border px-4 py-3 text-sm">
            <p className="font-medium text-foreground">
              {current.id} - {current.origin === "martin-muse" ? "Martin's Muse" : "RAID app"} ({current.generatedBy} for {current.onBehalfOf}), {fmtDay(current.generatedAt)}, {current.timeliness}
            </p>
            <p className="text-muted-foreground">Checksum {current.agenda.checksum.slice(0, 12)}, {current.ownerRequests.length} owner requests.</p>
            <a
              href={`data:text/plain;charset=utf-8,${encodeURIComponent(exportPack(current))}`}
              download={`${current.id}.txt`}
              className="text-sm text-primary underline underline-offset-4"
            >
              Export pack (for Muse)
            </a>
            {current.ownerRequests.length > 0 && (
              <details>
                <summary className="cursor-pointer text-foreground">Owner update requests</summary>
                <ul className="mt-2 flex flex-col gap-2">
                  {current.ownerRequests.map((o) => (
                    <li key={o.ownerEmail}>
                      <span className="font-medium text-foreground">{o.ownerName}</span> ({o.area}): {o.asks.map((a) => `${a.ref} ${a.ask}`).join("; ")}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No pack generated for w/c {fmtDay(ctx.thisWeek)} yet.</p>
        )}
        {canGeneratePack(user) && <GeneratePackForm weekOf={ctx.thisWeek} />}
      </Section>

      <Section
        title={`Pending proposals (${pending.length})`}
        description="Submitted minutes become proposals. Nothing changes the RAID log until Cosmin (chair) or Martin approves; escalated and strategy items need Martin."
      >
        {pending.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing waiting for approval.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {pending.map((p) => {
              const warnings = dedupeWarnings(p, ctx.raid.items, s.proposals)
              const approver = requiredApprover(p, ctx.raid.items, now)
              return (
                <li key={p.id} className="flex flex-col gap-3 rounded-md border border-border px-4 py-3">
                  <div className="flex flex-col gap-1 text-sm">
                    <p className="font-medium text-foreground">
                      {PROPOSAL_LABEL[p.kind]} {p.ref ? `on ${p.ref}` : ""} <span className="text-muted-foreground">({p.id}, w/c {fmtDay(p.weekOf)})</span>
                    </p>
                    <p className="text-muted-foreground">
                      Via {p.submittedVia} for {p.onBehalfOf}. Needs {approver === "ceo" ? "Martin" : "Cosmin or Martin"}.
                      {p.edits.length > 0 && ` Edited ${p.edits.length}x; original kept.`}
                    </p>
                    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
                      {Object.entries(p.fields).map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="capitalize text-muted-foreground">{k}</dt>
                          <dd className="text-foreground">{v}</dd>
                        </div>
                      ))}
                    </dl>
                    {warnings.map((w) => (
                      <p key={w.message} className={w.level === "block" ? "text-destructive" : "text-muted-foreground"}>
                        {w.level === "block" ? "Blocked: " : "Possible duplicate: "}
                        {w.message}
                      </p>
                    ))}
                  </div>
                  {canApprove(user, p, ctx.raid.items, now) && (
                    <ProposalControls
                      id={p.id}
                      fields={p.fields}
                      editable={editableFields(p.kind)}
                      needsCreateAnyway={p.kind === "new-item" && warnings.some((w) => w.level === "warn")}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      {canImportMinutes(user) && packOptions.length > 0 && (
        <Section title="Import minutes" description="Paste Muse minutes for a pack. Resubmitting the same submission ID returns the original proposals instead of duplicating them.">
          <ImportMinutesForm packs={packOptions.map((p) => ({ id: p.id, label: `${p.id} (w/c ${fmtDay(p.weekOf)})` }))} />
        </Section>
      )}

      {decided.length > 0 && (
        <Section title="Recently decided" description="Who approved or rejected what, and what changed.">
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {decided.map((p) => (
              <li key={p.id} className="flex flex-col gap-0.5 px-4 py-2 text-sm">
                <span className="text-foreground">
                  {p.id}: <span className="capitalize">{p.status}</span> by {p.decidedBy} on {fmtDay(p.decidedAt)}
                </span>
                <span className="text-muted-foreground">{p.status === "approved" ? p.changed : `Reason: ${p.reason}`}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Loop audit" description="Every pack, submission, edit and decision, with the Muse and the person it acted for.">
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {[...s.audit].reverse().slice(0, 30).map((a, i) => (
            <li key={`${a.at}-${i}`} className="flex flex-col gap-0.5 px-4 py-2 text-sm">
              <span className="text-foreground">
                {fmtDay(a.at)} - {a.action.replace(/-/g, " ")} by {a.actor} via {a.via}
                {a.onBehalfOf ? ` for ${a.onBehalfOf}` : ""}
              </span>
              <span className="text-muted-foreground">{a.detail}</span>
            </li>
          ))}
        </ul>
      </Section>
    </RaidFrame>
  )
}
