"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { createIntakeToken, decideMuseDraft, exportFactPack, revokeIntakeToken, submitMuseJson } from "@/app/muse/intake-actions"
import type { IntakeError } from "@/lib/muse/intake-shared"
import type { SectionDiff } from "@/lib/muse/intake-shared"

export type TokenView = { id: string; createdAt: string; expiresAt: string; status: "active" | "used" | "revoked" | "expired" }
export type DraftView = {
  id: string
  type: string
  status: "pending" | "approved" | "rejected"
  submittedBy: string
  via: string
  muse: string
  createdAt: string
  decidedBy: string | null
  factNote: string | null
  distribution: string | null
  checks: string[]
  citedFacts: string[]
  headline: string | null
  diff: SectionDiff[] | null
  actions: { title: string; owner: string; dueDate: string }[]
  raid: { ref: string; reason: string }[]
  social: { text: string; attribution: boolean }[]
}
export type RegisterView = { id: string; title: string; owner: string; dueDate: string; approvedBy: string }
export type AuditView = { id: number; at: string; kind: string; codes: string[] }

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "short" })

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {children}
    </div>
  )
}

function ExportBlock() {
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<string | null>(null)
  const [prompt, setPrompt] = useState<string | null>(null)
  const run = (mode: "file" | "prompt") =>
    start(async () => {
      const r = await exportFactPack()
      if (!r.ok) return setMsg(r.message)
      if (mode === "file") {
        download(r.bundle.fileName, r.bundle.file)
        setMsg(`Downloaded ${r.bundle.fileName}. Signed export valid until ${when(r.bundle.expiresAt)}.`)
      } else {
        setPrompt(r.bundle.promptPack)
        try {
          await navigator.clipboard.writeText(r.bundle.promptPack)
          setMsg("Muse prompt pack copied. Paste it into Muse.")
        } catch {
          setMsg("Prompt pack ready below. Select it and copy it into Muse.")
        }
      }
    })
  return (
    <Block title="1. Export for Muse">
      <p className="text-sm leading-relaxed text-muted-foreground">
        A signed export of this week&apos;s fact pack and the rules Muse must follow. If the data changes after you export, export again.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="outline" disabled={pending} onClick={() => run("file")} className="w-full sm:w-auto">Download fact pack</Button>
        <Button disabled={pending} onClick={() => run("prompt")} className="w-full sm:w-auto">Copy Muse prompt pack</Button>
      </div>
      {msg && <p className="text-sm text-foreground" role="status">{msg}</p>}
      {prompt && <Textarea readOnly value={prompt} aria-label="Muse prompt pack" className="h-40 font-mono text-xs" />}
    </Block>
  )
}

function TokenBlock({ tokens }: { tokens: TokenView[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [fresh, setFresh] = useState<{ token: string; expiresAt: string } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <Block title="Direct Muse submission (optional)">
      <p className="text-sm leading-relaxed text-muted-foreground">
        A single-use token lets your Muse post straight to the intake endpoint for this week&apos;s fact pack. It expires in 2 hours and is shown once.
      </p>
      <Button
        variant="outline"
        disabled={pending}
        className="w-full sm:w-auto"
        onClick={() =>
          start(async () => {
            const r = await createIntakeToken()
            if (!r.ok) return setMsg(r.message)
            setFresh({ token: r.token, expiresAt: r.expiresAt })
            setMsg(null)
            router.refresh()
          })
        }
      >
        Create intake token
      </Button>
      {fresh && (
        <div className="flex flex-col gap-1 rounded-md border border-primary/30 bg-primary/5 p-3">
          <span className="text-xs text-muted-foreground">Copy now. It will not be shown again. Expires {when(fresh.expiresAt)}.</span>
          <code className="break-all font-mono text-xs text-foreground">{fresh.token}</code>
        </div>
      )}
      {msg && <p className="text-sm text-destructive" role="alert">{msg}</p>}
      {tokens.length > 0 && (
        <ul className="flex flex-col divide-y divide-border text-sm">
          {tokens.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="font-mono text-xs text-muted-foreground">{t.id}</span>
              <span className="text-xs text-muted-foreground">created {when(t.createdAt)} · {t.status}</span>
              {t.status === "active" && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => start(async () => { await revokeIntakeToken(t.id); router.refresh() })}
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Block>
  )
}

function PasteBlock() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [raw, setRaw] = useState("")
  const [result, setResult] = useState<{ ok: boolean; message: string; errors?: IntakeError[] } | null>(null)
  return (
    <Block title="2. Submit Muse's JSON">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Paste or upload Muse&apos;s reply. It is checked against the exact fact pack it was written from and, if valid, becomes a draft for review. Nothing goes live until approved.
      </p>
      <label className="sr-only" htmlFor="muse-json">Muse JSON</label>
      <Textarea id="muse-json" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder='{"schemaVersion": "muse-intake/1.0.0", ...}' className="h-40 font-mono text-xs" />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="file"
          accept="application/json,.json"
          aria-label="Upload Muse JSON file"
          className="text-sm text-muted-foreground file:mr-3 file:rounded-md file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-sm file:text-foreground"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            if (f) setRaw(await f.text())
          }}
        />
        <Button
          disabled={pending || raw.trim().length === 0}
          className="w-full sm:ml-auto sm:w-auto"
          onClick={() =>
            start(async () => {
              const r = await submitMuseJson(raw)
              if (r.ok) {
                setResult({ ok: true, message: r.duplicate ? "Already received. Showing the existing draft." : "Valid. Draft created and waiting for approval." })
                setRaw("")
                router.refresh()
              } else setResult({ ok: false, message: r.message, errors: r.errors })
            })
          }
        >
          Validate and submit
        </Button>
      </div>
      {result && (
        <div role={result.ok ? "status" : "alert"} className="flex flex-col gap-2">
          <p className={`text-sm ${result.ok ? "text-foreground" : "text-destructive"}`}>{result.message}</p>
          {result.errors && result.errors.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-md border border-border bg-muted p-3 font-mono text-xs text-foreground">
              {result.errors.map((e, i) => (
                <li key={i}>
                  <span className="text-destructive">{e.code}</span> {e.path}
                  {e.detail ? ` (${e.detail})` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Block>
  )
}

function DiffView({ diff }: { diff: SectionDiff[] }) {
  const changed = diff.filter((d) => d.added.length || d.removed.length)
  if (changed.length === 0) return <p className="text-xs text-muted-foreground">Same claims as the deterministic summary.</p>
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Differences from the deterministic summary</summary>
      <div className="mt-2 flex flex-col gap-2">
        {changed.map((d) => (
          <div key={d.section} className="flex flex-col gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{d.section}</span>
            {d.added.map((t, i) => <p key={`a${i}`} className="border-l-2 border-primary pl-2 text-foreground">+ {t}</p>)}
            {d.removed.map((t, i) => <p key={`r${i}`} className="border-l-2 border-border pl-2 text-muted-foreground line-through">{t}</p>)}
          </div>
        ))}
      </div>
    </details>
  )
}

function DraftCard({ d }: { d: DraftView }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<string | null>(null)
  const decide = (decision: "approved" | "rejected") =>
    start(async () => {
      const r = await decideMuseDraft(d.id, decision)
      if (!r.ok) setMsg(r.message ?? "Could not save the decision.")
      router.refresh()
    })
  return (
    <li className="flex flex-col gap-3 rounded-md border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{d.type.toUpperCase()} submission from {d.muse}</span>
        <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
          {d.status === "pending" ? "Awaiting approval" : `${d.status === "approved" ? "Approved" : "Rejected"}${d.decidedBy ? ` by ${d.decidedBy}` : ""}`}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">Submitted by {d.submittedBy} via {d.via} · {when(d.createdAt)} · cites {d.citedFacts.join(", ") || "no facts"}</p>
      {d.distribution && <p className="text-sm font-medium text-foreground">{d.distribution}</p>}
      {d.factNote && <p className={d.distribution ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{d.factNote}</p>}
      {d.headline && <p className="text-sm leading-relaxed text-foreground">{d.headline}</p>}
      {d.diff && <DiffView diff={d.diff} />}
      {d.actions.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-foreground">
          {d.actions.map((a, i) => <li key={i}>{a.title} <span className="text-muted-foreground">· {a.owner} · due {a.dueDate}</span></li>)}
        </ul>
      )}
      {d.raid.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-foreground">
          {d.raid.map((r, i) => <li key={i}><span className="font-mono text-xs text-muted-foreground">{r.ref}</span> {r.reason}</li>)}
        </ul>
      )}
      {d.social.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-foreground">
          {d.social.map((c, i) => <li key={i}>{c.text}{c.attribution ? <span className="text-muted-foreground"> (attribution claim)</span> : null}</li>)}
        </ul>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer font-medium">Validation passed ({d.checks.length} checks)</summary>
        <ul className="mt-1 list-inside list-disc">{d.checks.map((c) => <li key={c}>{c}</li>)}</ul>
      </details>
      {d.status === "pending" && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button disabled={pending} onClick={() => decide("approved")} className="w-full sm:w-auto">Approve</Button>
          <Button variant="outline" disabled={pending} onClick={() => decide("rejected")} className="w-full sm:w-auto">Reject</Button>
        </div>
      )}
      {msg && <p className="text-sm text-destructive" role="alert">{msg}</p>}
    </li>
  )
}

export function IntakePanel({
  enabled,
  disabledMessage,
  roleLabel,
  allowedTypes,
  tokens,
  drafts,
  register,
  audit,
}: {
  enabled: boolean
  disabledMessage: string
  roleLabel: string
  allowedTypes: string[]
  tokens: TokenView[]
  drafts: DraftView[]
  register: RegisterView[]
  audit: AuditView[]
}) {
  if (!enabled) return <p className="rounded-lg border border-border bg-muted p-4 text-sm text-muted-foreground">{disabledMessage}</p>
  const pending = drafts.filter((d) => d.status === "pending")
  const decided = drafts.filter((d) => d.status !== "pending")
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Signed in as {roleLabel}. You can submit: {allowedTypes.join(", ")}. Preview storage is held in memory only and resets when the preview restarts.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <ExportBlock />
        <PasteBlock />
      </div>
      <TokenBlock tokens={tokens} />
      <Block title={`3. Review (${pending.length} awaiting approval)`}>
        {drafts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No submissions yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {[...pending, ...decided].map((d) => <DraftCard key={d.id} d={d} />)}
          </ul>
        )}
      </Block>
      <Block title="Preview action register">
        <p className="text-xs text-muted-foreground">Approved Muse actions land here in preview. They are not written to the live actions or RAID log.</p>
        {register.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing approved yet.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm text-foreground">
            {register.map((r) => <li key={r.id}>{r.title} <span className="text-muted-foreground">· {r.owner} · due {r.dueDate} · approved by {r.approvedBy}</span></li>)}
          </ul>
        )}
      </Block>
      {audit.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium">Intake audit trail ({audit.length})</summary>
          <ul className="mt-2 flex flex-col gap-0.5 font-mono">
            {audit.map((a) => <li key={a.id}>{when(a.at)} {a.kind} {a.codes.join(" ")}</li>)}
          </ul>
        </details>
      )}
    </div>
  )
}
