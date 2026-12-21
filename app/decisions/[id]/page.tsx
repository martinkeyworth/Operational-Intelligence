import { notFound } from "next/navigation"
import { requireUser } from "@/lib/access"
import { Section } from "@/components/feeds/frame"
import { DecisionsFrame, StatusPill, fmtAt, fmtDate } from "@/components/decisions/frame"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  MAX_REASON,
  canDecide,
  canSetDecideBy,
  factConfirmed,
  leaderName,
  notificationPlan,
  sourceLabel,
} from "@/lib/decisions/decision-shared"
import { canSeeDecisions, loadDecisionViews, resolveNow } from "@/lib/decisions/server"
import { storeMode } from "@/lib/decisions/store"
import { decideAction, resolveSubItemAction, setDecideByAction } from "@/app/decisions/actions"

export const dynamic = "force-dynamic"

const DONE: Record<string, string> = {
  decide: "Decision logged.",
  resolve: "Question resolved and logged.",
  "decide-by": "Decide-by date updated and logged.",
}

export default async function DecisionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ asOf?: string; error?: string; done?: string }>
}) {
  const user = await requireUser()
  const allowed = canSeeDecisions(user)
  const { id } = await params
  const sp = await searchParams
  const { now, simulated } = resolveNow(sp.asOf)
  const { views, events } = allowed ? await loadDecisionViews(user, now) : { views: [], events: [] }
  const v = views.find((x) => x.id === id)
  if (allowed && !v) notFound()
  const mine = events.filter((e) => e.decisionId === id)
  const owner = v ? canDecide(v, user.email) : false
  const plan = v ? notificationPlan(v) : null

  return (
    <DecisionsFrame user={user} allowed={allowed} active="/decisions" mode={storeMode()} simulated={simulated} title={v?.title ?? "Decision"} subtitle={v?.question}>
      {v && (
        <>
          {sp.error && (
            <p role="alert" className="rounded-md border border-destructive px-4 py-3 text-sm text-destructive">
              {sp.error}
            </p>
          )}
          {sp.done && DONE[sp.done] && (
            <p role="status" className="rounded-md border border-border bg-muted px-4 py-3 text-sm text-foreground">
              {DONE[sp.done]}
            </p>
          )}

          <dl className="grid grid-cols-1 gap-3 text-sm md:grid-cols-4">
            <div className="flex flex-col gap-1">
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <StatusPill status={v.status} />
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-muted-foreground">Owner(s)</dt>
              <dd className="text-foreground">{v.ownerEmails.map(leaderName).join(", ")}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-muted-foreground">Decide by</dt>
              <dd className="text-foreground">
                {fmtDate(v.decideBy)}
                {v.daysOverdue > 0 && <span className="text-destructive"> · {v.daysOverdue} day(s) overdue</span>}
                {v.decideByNote && <span className="block text-muted-foreground">{v.decideByNote}</span>}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-muted-foreground">If undecided</dt>
              <dd className="leading-relaxed text-foreground">{v.consequence}</dd>
            </div>
          </dl>
          {v.seedLabel && <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{v.seedLabel}</p>}

          {canSetDecideBy(v, user.email) && !v.decided && (
            <form action={setDecideByAction} className="flex flex-col gap-2 md:flex-row md:items-end">
              <input type="hidden" name="decisionId" value={v.id} />
              <div className="flex flex-col gap-1">
                <Label htmlFor="decideBy">Set decide-by date</Label>
                <Input id="decideBy" name="decideBy" type="date" defaultValue={v.decideBy ?? ""} required className="w-full md:w-48" />
              </div>
              <Button type="submit" variant="outline">
                Save date
              </Button>
            </form>
          )}

          <Section title="Supporting facts" description="Every fact shows where it came from. Anything not in the fact pack is labelled unconfirmed or missing.">
            <ul className="flex flex-col gap-2">
              {v.facts.map((f, i) => (
                <li key={i} className="flex flex-col gap-1 rounded-md border border-border px-4 py-2 text-sm">
                  <span className="text-foreground">
                    <span className="font-medium">{f.label}:</span> {f.value ?? <em className="text-muted-foreground">not known</em>}
                  </span>
                  <span className={factConfirmed(f) ? "text-xs text-muted-foreground" : "text-xs font-medium text-destructive"}>{sourceLabel(f.source)}</span>
                </li>
              ))}
            </ul>
          </Section>

          {v.subItems && v.subItems.length > 0 && (
            <Section title="Questions to resolve" description="The decision can't be completed while any question is open.">
              <ol className="flex flex-col gap-3">
                {v.subItems.map((s) => {
                  const r = v.resolved[s.id]
                  return (
                    <li key={s.id} className="flex flex-col gap-2 rounded-md border border-border px-4 py-3 text-sm">
                      <span className="font-medium text-foreground">{s.question}</span>
                      {s.alternatives && <span className="text-muted-foreground">Alternatives (none settled): {s.alternatives.join(" / ")}</span>}
                      {r ? (
                        <span className="text-foreground">
                          Resolved: <strong>{r.resolution}</strong> — {leaderName(r.by)}, {fmtAt(r.at)}
                        </span>
                      ) : owner && !v.decided ? (
                        <form action={resolveSubItemAction} className="flex flex-col gap-2 md:flex-row md:items-end">
                          <input type="hidden" name="decisionId" value={v.id} />
                          <input type="hidden" name="subItemId" value={s.id} />
                          <div className="flex flex-1 flex-col gap-1">
                            <Label htmlFor={`res-${s.id}`}>Answer</Label>
                            <Input
                              id={`res-${s.id}`}
                              name="resolution"
                              required
                              maxLength={MAX_REASON}
                              list={s.alternatives ? `alt-${s.id}` : undefined}
                              placeholder={s.alternatives ? `${s.alternatives.join(" / ")} or "Other: …"` : undefined}
                            />
                            {s.alternatives && (
                              <datalist id={`alt-${s.id}`}>
                                {s.alternatives.map((a) => (
                                  <option key={a} value={a} />
                                ))}
                              </datalist>
                            )}
                          </div>
                          <Button type="submit" variant="outline">
                            Resolve
                          </Button>
                        </form>
                      ) : (
                        <span className="text-muted-foreground">Open</span>
                      )}
                    </li>
                  )
                })}
              </ol>
            </Section>
          )}

          <Section title="Decide">
            {v.decided ? (
              <p className="text-sm text-foreground">
                <strong>{v.options.find((o) => o.id === v.decided!.optionId)?.label}</strong> — {leaderName(v.decided.by)}, {fmtAt(v.decided.at)}
                {v.decided.reason && <span className="block text-muted-foreground">Reason: {v.decided.reason}</span>}
              </p>
            ) : owner ? (
              <form action={decideAction} className="flex flex-col gap-3">
                <input type="hidden" name="decisionId" value={v.id} />
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium text-foreground">Choose one</legend>
                  {v.options.map((o, i) => (
                    <label key={o.id} className="flex items-center gap-2 text-sm text-foreground">
                      <input type="radio" name="optionId" value={o.id} required defaultChecked={i === 0} />
                      {o.label}
                    </label>
                  ))}
                </fieldset>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="reason">Reason (optional)</Label>
                  <Textarea id="reason" name="reason" maxLength={MAX_REASON} rows={3} />
                </div>
                <Button type="submit" disabled={v.openSubItems.length > 0} className="w-full md:w-auto md:self-start">
                  {v.openSubItems.length > 0 ? `Resolve ${v.openSubItems.length} question(s) first` : "Log decision"}
                </Button>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">Only {v.ownerEmails.map(leaderName).join(" or ")} can decide this.</p>
            )}
          </Section>

          {plan && (
            <Section title="Notification (design only)">
              <p className="text-sm leading-relaxed text-foreground">
                {plan.reason}. Would notify: {plan.recipients.map(leaderName).join(", ")}. Martin is never notified; he sees the board log.
              </p>
              <p className="text-sm font-medium text-muted-foreground">Not sent — {plan.disabledBecause}</p>
            </Section>
          )}

          <Section title="Audit log">
            {mine.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing logged yet.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm text-foreground">
                {mine.map((e, i) => (
                  <li key={i}>
                    {fmtAt(e.at)} · {leaderName(e.by)} ·{" "}
                    {e.type === "decided"
                      ? `decided: ${v.options.find((o) => o.id === e.optionId)?.label ?? e.optionId}${e.reason ? ` (${e.reason})` : ""}`
                      : e.type === "sub-item-resolved"
                        ? `resolved "${v.subItems?.find((s) => s.id === e.subItemId)?.question ?? e.subItemId}": ${e.resolution}`
                        : `set decide-by to ${fmtDate(e.decideBy)}`}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </DecisionsFrame>
  )
}
