import Link from "next/link"
import { notFound } from "next/navigation"
import { requireUser } from "@/lib/access"
import {
  canManageItem,
  canMerge,
  canSeeItem,
  canSeeRaid,
  escalationFor,
  isLive,
  needsRetest,
  REASON_LABEL,
  TRANSITIONS,
  TYPE_LABEL,
} from "@/lib/raid/raid-shared"
import { AREA_OWNERS } from "@/lib/feeds/registry-shared"
import { loadRaid } from "@/lib/raid/store"
import { fmtDay, LevelText, RaidFrame, StatePill } from "@/components/raid/frame"
import { Section, fmtTime } from "@/components/feeds/frame"
import { CloseForm, DecisionForm, MergeForm, MoveForm, RetestForm } from "@/components/raid/forms"

export const dynamic = "force-dynamic"

export default async function RaidItemPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  const allowed = canSeeRaid(user)
  const { id } = await params
  const load = await loadRaid()
  const item = load.items.find((i) => i.id === Number(id))
  if (allowed && (!item || !canSeeItem(user, item))) notFound()
  if (!item) return <RaidFrame user={user} allowed={false} mode={load.mode} title="RAID item">{null}</RaidFrame>
  const now = Date.now()
  const esc = escalationFor(item, now)
  const manage = canManageItem(user, item) && isLive(item)
  const mergedInto = item.mergedIntoId ? load.items.find((i) => i.id === item.mergedIntoId) : null
  const candidates = canMerge(user, item) && isLive(item)
    ? load.items.filter((x) => x.id !== item.id && x.type === item.type && isLive(x) && canMerge(user, x)).map(({ id, ref, title }) => ({ id, ref, title }))
    : []

  const facts: [string, React.ReactNode][] = [
    ["Type", TYPE_LABEL[item.type]],
    ["Owner", `${item.ownerName} (${item.ownerEmail})`],
    ["Area", `${AREA_OWNERS[item.area].label}${item.siteId ? ` · site ${item.siteId}` : ""}`],
    ["Impact", <LevelText key="i" level={item.impact} />],
    ["Severity", <LevelText key="s" level={item.severity} />],
    ...(item.type === "R" ? [["Likelihood", <LevelText key="l" level={item.likelihood} />] as [string, React.ReactNode]] : []),
    ["Due", fmtDay(item.dueDate)],
    ["Review", fmtDay(item.reviewDate)],
    ...(needsRetest(item.type) ? [["Next retest", fmtDay(item.nextRetestDate)] as [string, React.ReactNode]] : []),
    ["Source", item.source.kind === "feed" ? `Feed ${item.source.feedId} (${item.source.exceptionKind})` : `${item.source.kind}: ${item.source.detail}`],
    ["Links", [item.links.kpiKey && `KPI ${item.links.kpiKey}`, item.links.personId && `person ${item.links.personId}`, item.links.project && `project ${item.links.project}`].filter(Boolean).join(" · ") || "—"],
    ["Next action", item.nextAction],
    ["Decision needed", item.decision.needed ? `${item.decision.what} (by ${item.decision.by}, ${fmtDay(item.decision.byDate)})` : "No"],
  ]

  return (
    <RaidFrame user={user} allowed={allowed} mode={load.mode} title={`${item.ref} ${item.title}`} subtitle={item.description}>
      <div className="flex flex-wrap items-center gap-3">
        <StatePill state={item.state} />
        {esc.level > 0 ? (
          <p className="text-sm text-destructive">
            <span className="font-medium">{esc.label}</span> ({esc.reasons.map((r) => REASON_LABEL[r]).join(", ")}). Owner stays {item.ownerName}.
          </p>
        ) : (
          isLive(item) && <p className="text-sm text-muted-foreground">Not escalated.</p>
        )}
        {mergedInto && (
          <p className="text-sm text-muted-foreground">
            Merged into <Link href={`/raid/${mergedInto.id}`} className="underline">{mergedInto.ref}</Link>.
          </p>
        )}
      </div>

      <dl className="grid gap-x-6 gap-y-3 rounded-md border border-border p-4 sm:grid-cols-2">
        {facts.map(([k, v]) => (
          <div key={k} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="text-sm text-foreground">{v}</dd>
          </div>
        ))}
      </dl>

      {item.closure && (
        <Section title="Closure">
          <p className="text-sm leading-relaxed text-foreground">
            Closed by {item.closure.actor} on {fmtTime(item.closure.at)}. Evidence: {item.closure.evidence}. Residual: {item.closure.residual}.
            {item.closure.retestOutcome && ` Closing retest: ${item.closure.retestOutcome}.`}
          </p>
        </Section>
      )}

      {manage && (
        <div className="grid gap-4 lg:grid-cols-2">
          <MoveForm id={item.id} targets={TRANSITIONS[item.state].filter((t) => t !== "closed")} />
          {item.state === "monitoring" && <CloseForm id={item.id} needsRetest={needsRetest(item.type)} />}
          {item.decision.needed && <DecisionForm id={item.id} />}
          {needsRetest(item.type) && <RetestForm id={item.id} />}
          <MergeForm id={item.id} candidates={candidates} />
        </div>
      )}
      {!manage && item.state === "closed" && canManageItem(user, item) && needsRetest(item.type) && <RetestForm id={item.id} />}

      <Section title="Actions">
        <ul className="flex flex-col gap-1 text-sm">
          {item.actions.map((a) => (
            <li key={a.id} className="text-foreground">
              {a.done ? "Done" : "Open"}: {a.text} ({a.owner}, due {fmtDay(a.due)})
            </li>
          ))}
        </ul>
      </Section>

      {item.decisions.length > 0 && (
        <Section title="Decision log">
          <ul className="flex flex-col gap-2 text-sm">
            {item.decisions.map((d, n) => (
              <li key={n} className="rounded-md border border-border p-3 leading-relaxed text-foreground">
                <p className="font-medium">{d.decision}</p>
                <p className="text-muted-foreground">
                  {d.decisionMaker}, {fmtDay(d.date)}. Options: {d.options.join("; ")}. Rationale: {d.rationale}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {item.retests.length > 0 && (
        <Section title="Retests">
          <ul className="flex flex-col gap-1 text-sm">
            {item.retests.map((r, n) => (
              <li key={n} className="text-foreground">
                {fmtTime(r.at)} · <span className={r.result === "pass" ? "" : "font-medium text-destructive"}>{r.result}</span> · {r.actor}: {r.evidence}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="History" description="Append-only. Every change, decision, retest, merge and closure.">
        <ol className="flex flex-col gap-1 text-sm">
          {item.history.map((h, n) => (
            <li key={n} className="text-foreground">
              <span className="text-muted-foreground">{fmtTime(h.at)}</span> · {h.actor} · {h.kind}
              {h.from && h.to ? ` (${h.from} → ${h.to})` : ""}: {h.reason}
            </li>
          ))}
        </ol>
      </Section>
    </RaidFrame>
  )
}
