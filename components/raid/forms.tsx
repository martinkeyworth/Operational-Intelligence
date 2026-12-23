"use client"

import Link from "next/link"
import { useActionState, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  closeRaidItem,
  createRaidItem,
  mergeRaidItem,
  moveRaidItem,
  recordRaidDecision,
  recordRaidRetest,
  type RaidActionState,
} from "@/app/raid/actions"
import { LEVELS, LEVEL_OPTION_LABEL, RAID_TYPES, STATE_LABEL, TYPE_LABEL, type RaidDraft, type RaidState } from "@/lib/raid/raid-shared"
import { AREA_OWNERS, FEED_AREAS } from "@/lib/feeds/registry-shared"

const initial: RaidActionState = { ok: false }
const selectCls = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"

function Result({ state }: { state: RaidActionState }) {
  if (state.ok && state.message) return <p role="status" className="text-sm text-primary">{state.message}</p>
  if (!state.error) return null
  return (
    <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      <p>{state.error}</p>
      {state.errors && state.errors.length > 1 && (
        <ul className="list-disc pl-5">
          {state.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {state.duplicates && state.duplicates.length > 0 && (
        <ul className="flex flex-col gap-1">
          {state.duplicates.map((d) => (
            <li key={d.id}>
              <Link href={`/raid/${d.id}`} className="font-medium underline">
                {d.ref}
              </Link>{" "}
              ({d.strength === "block" ? "blocks" : "warning"}: {d.why})
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** Required attributes help, but the server re-checks every field before saving. */
export function CreateRaidForm({ prefill }: { prefill?: Partial<RaidDraft> }) {
  const [state, action, pending] = useActionState(createRaidItem, initial)
  const [type, setType] = useState(prefill?.type ?? "R")
  const [decision, setDecision] = useState(prefill?.decision?.needed ? "yes" : prefill?.decision ? "no" : "")
  const [area, setArea] = useState(prefill?.area ?? "ops")
  const feed = prefill?.source?.kind === "feed" ? prefill.source : null
  return (
    <form action={action} className="flex max-w-3xl flex-col gap-5">
      {feed && (
        <>
          <input type="hidden" name="sourceKind" value="feed" />
          <input type="hidden" name="feedId" value={feed.feedId} />
          <input type="hidden" name="exceptionKind" value={feed.exceptionKind} />
          <p className="rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground">
            Pre-filled from the {feed.feedId} feed exception ({feed.exceptionKind}). Saving checks it isn&apos;t already logged.
          </p>
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type" htmlFor="type">
          <select id="type" name="type" required className={selectCls} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {RAID_TYPES.map((t) => (
              <option key={t} value={t}>{TYPE_LABEL[t]}</option>
            ))}
          </select>
        </Field>
        <Field label="Area" htmlFor="area">
          <select id="area" name="area" required className={selectCls} value={area} onChange={(e) => setArea(e.target.value as typeof area)}>
            {FEED_AREAS.map((a) => (
              <option key={a} value={a}>{AREA_OWNERS[a].label} ({AREA_OWNERS[a].name})</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Title" htmlFor="title">
        <Input id="title" name="title" required maxLength={160} defaultValue={prefill?.title} />
      </Field>
      <Field label="Description" htmlFor="description">
        <Textarea id="description" name="description" required rows={3} defaultValue={prefill?.description} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Owner (named person)" htmlFor="ownerName">
          <Input id="ownerName" name="ownerName" required defaultValue={prefill?.ownerName ?? AREA_OWNERS[area].name} key={`n-${area}`} />
        </Field>
        <Field label="Owner email" htmlFor="ownerEmail">
          <Input id="ownerEmail" name="ownerEmail" type="email" required defaultValue={prefill?.ownerEmail ?? AREA_OWNERS[area].email} key={`e-${area}`} />
        </Field>
        <Field label="Site ID (if site-specific)" htmlFor="siteId">
          <Input id="siteId" name="siteId" inputMode="numeric" defaultValue={prefill?.siteId ?? ""} />
        </Field>
        <Field label="Impact" htmlFor="impact">
          <select id="impact" name="impact" required className={selectCls} defaultValue={prefill?.impact ?? ""}>
            <option value="" disabled>Choose…</option>
            {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_OPTION_LABEL[l]}</option>)}
          </select>
        </Field>
        <Field label="Severity / priority" htmlFor="severity">
          <select id="severity" name="severity" required className={selectCls} defaultValue={prefill?.severity ?? ""}>
            <option value="" disabled>Choose…</option>
            {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_OPTION_LABEL[l]}</option>)}
          </select>
        </Field>
        <Field label={type === "R" ? "Likelihood" : "Likelihood (risks only)"} htmlFor="likelihood">
          <select id="likelihood" name="likelihood" required={type === "R"} disabled={type !== "R"} className={selectCls} defaultValue={prefill?.likelihood ?? ""}>
            <option value="">{type === "R" ? "Choose…" : "Not applicable"}</option>
            {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_OPTION_LABEL[l]}</option>)}
          </select>
        </Field>
        <Field label="Due date" htmlFor="dueDate">
          <Input id="dueDate" name="dueDate" type="date" required defaultValue={prefill?.dueDate} />
        </Field>
        <Field label="Review / retest date" htmlFor="reviewDate" hint="On or before the due date.">
          <Input id="reviewDate" name="reviewDate" type="date" required defaultValue={prefill?.reviewDate} />
        </Field>
      </div>
      {!feed && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Source" htmlFor="sourceKind">
            <select id="sourceKind" name="sourceKind" required className={selectCls} defaultValue="review">
              {["review", "meeting", "audit", "incident", "person"].map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </Field>
          <Field label="Where it came from" htmlFor="sourceDetail">
            <Input id="sourceDetail" name="sourceDetail" required placeholder="e.g. Weekly leadership 15 Dec" />
          </Field>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Linked KPI" htmlFor="kpiKey">
          <Input id="kpiKey" name="kpiKey" defaultValue={prefill?.links?.kpiKey ?? ""} />
        </Field>
        <Field label="Linked person" htmlFor="personId">
          <Input id="personId" name="personId" defaultValue={prefill?.links?.personId ?? ""} />
        </Field>
        <Field label="Linked project" htmlFor="project" hint={type === "D" ? "Dependencies need at least one link." : undefined}>
          <Input id="project" name="project" defaultValue={prefill?.links?.project ?? ""} />
        </Field>
      </div>
      <Field label="Next action" htmlFor="nextAction">
        <Input id="nextAction" name="nextAction" required defaultValue={prefill?.nextAction} />
      </Field>
      <fieldset className="flex flex-col gap-3 rounded-md border border-border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">Decision needed?</legend>
        <div className="flex gap-4 text-sm">
          {["no", "yes"].map((v) => (
            <label key={v} className="flex items-center gap-2">
              <input type="radio" name="decisionNeeded" value={v} required checked={decision === v} onChange={() => setDecision(v)} />
              {v === "yes" ? "Yes" : "No"}
            </label>
          ))}
        </div>
        {decision === "yes" && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="What decision" htmlFor="decisionWhat"><Input id="decisionWhat" name="decisionWhat" required /></Field>
            <Field label="By whom" htmlFor="decisionBy"><Input id="decisionBy" name="decisionBy" required /></Field>
            <Field label="By when" htmlFor="decisionByDate"><Input id="decisionByDate" name="decisionByDate" type="date" required /></Field>
          </div>
        )}
      </fieldset>
      {state.duplicates?.some((d) => d.strength === "warn") && !state.duplicates.some((d) => d.strength === "block") && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" name="createAnyway" value="yes" /> I&apos;ve checked: this is a different item
        </label>
      )}
      <Result state={state} />
      <div>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">{pending ? "Checking…" : "Raise item"}</Button>
      </div>
    </form>
  )
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-md border border-border p-4">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  )
}

export function MoveForm({ id, targets }: { id: number; targets: RaidState[] }) {
  const [state, action, pending] = useActionState(moveRaidItem, initial)
  if (!targets.length) return null
  return (
    <Panel title="Change status">
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} />
        <Field label="Move to" htmlFor={`to-${id}`}>
          <select id={`to-${id}`} name="to" className={selectCls} required>
            {targets.map((t) => <option key={t} value={t}>{STATE_LABEL[t]}</option>)}
          </select>
        </Field>
        <Field label="Reason" htmlFor={`reason-${id}`}><Input id={`reason-${id}`} name="reason" required /></Field>
        <Result state={state} />
        <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">Update status</Button>
      </form>
    </Panel>
  )
}

export function DecisionForm({ id }: { id: number }) {
  const [state, action, pending] = useActionState(recordRaidDecision, initial)
  return (
    <Panel title="Record a decision">
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} />
        <Field label="Options considered (one per line)" htmlFor="options"><Textarea id="options" name="options" rows={3} required /></Field>
        <Field label="Decision" htmlFor="decision"><Input id="decision" name="decision" required /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Decision-maker" htmlFor="decisionMaker"><Input id="decisionMaker" name="decisionMaker" required /></Field>
          <Field label="Date" htmlFor="date"><Input id="date" name="date" type="date" required /></Field>
        </div>
        <Field label="Rationale" htmlFor="rationale"><Textarea id="rationale" name="rationale" rows={2} required /></Field>
        <Field label="Resulting actions (one per line)" htmlFor="resultingActions"><Textarea id="resultingActions" name="resultingActions" rows={2} /></Field>
        <Result state={state} />
        <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">Record decision</Button>
      </form>
    </Panel>
  )
}

export function RetestForm({ id }: { id: number }) {
  const [state, action, pending] = useActionState(recordRaidRetest, initial)
  return (
    <Panel title="Record a retest">
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} />
        <Field label="Result" htmlFor="result">
          <select id="result" name="result" className={selectCls} required>
            <option value="pass">Pass</option>
            <option value="fail">Fail</option>
            <option value="changed">Changed</option>
          </select>
        </Field>
        <Field label="Evidence" htmlFor="evidence"><Textarea id="evidence" name="evidence" rows={2} required /></Field>
        <Result state={state} />
        <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">Record retest</Button>
      </form>
    </Panel>
  )
}

export function CloseForm({ id, needsRetest }: { id: number; needsRetest: boolean }) {
  const [state, action, pending] = useActionState(closeRaidItem, initial)
  return (
    <Panel title="Close">
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} />
        <Field label="Evidence / outcome" htmlFor="close-evidence"><Textarea id="close-evidence" name="evidence" rows={2} required /></Field>
        <Field label="Residual risk / impact" htmlFor="residual"><Input id="residual" name="residual" required /></Field>
        {needsRetest && (
          <Field label="Closing retest outcome" htmlFor="retestOutcome">
            <select id="retestOutcome" name="retestOutcome" className={selectCls} required defaultValue="">
              <option value="" disabled>Choose…</option>
              <option value="pass">Pass</option>
              <option value="fail">Fail</option>
              <option value="changed">Changed</option>
            </select>
          </Field>
        )}
        <Result state={state} />
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">Close item</Button>
      </form>
    </Panel>
  )
}

export function MergeForm({ id, candidates }: { id: number; candidates: { id: number; ref: string; title: string }[] }) {
  const [state, action, pending] = useActionState(mergeRaidItem, initial)
  if (!candidates.length) return null
  return (
    <Panel title="Merge as a duplicate">
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} />
        <Field label="Merge this into" htmlFor="intoId">
          <select id="intoId" name="intoId" className={selectCls} required>
            {candidates.map((c) => <option key={c.id} value={c.id}>{c.ref} {c.title}</option>)}
          </select>
        </Field>
        <Field label="Reason" htmlFor="merge-reason"><Input id="merge-reason" name="reason" required /></Field>
        <p className="text-xs text-muted-foreground">Both histories are kept. This item stays as a pointer to the one it merges into.</p>
        <Result state={state} />
        <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">Merge</Button>
      </form>
    </Panel>
  )
}
