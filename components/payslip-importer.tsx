"use client"

import { useActionState, useEffect, useMemo, useRef, useState } from "react"
import { CheckCircle2, Download, FileJson, FileStack, Loader2, UserPlus } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  createHistoricalPerson,
  finishPayslipImportBatch,
  importPayslipRow,
  previewPayslipImport,
  startPayslipImportBatch,
  type ImportPreview,
  type PersonFormState,
} from "@/app/admin/payslips/actions"
import { MAX_PDF_BYTES, basename, buildReportCsv, type RowStatus } from "@/lib/payslip-import-shared"
import { fmtMoney } from "@/lib/pay-shared"

type Site = { id: number; name: string }
type Preview = Extract<ImportPreview, { ok: true }>

const STATUS_LABEL: Record<RowStatus, string> = {
  create: "Will create",
  duplicate: "Duplicate",
  unmatched: "Unmatched employee",
  "missing-pdf": "Missing PDF",
  error: "Error",
}
const STATUS_VARIANT: Record<RowStatus, "default" | "secondary" | "outline" | "destructive"> = {
  create: "default",
  duplicate: "secondary",
  unmatched: "outline",
  "missing-pdf": "outline",
  error: "destructive",
}

function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export function PayslipImporter({ sites, writeBlock }: { sites: Site[]; writeBlock: string | null }) {
  const [jsonFile, setJsonFile] = useState<File | null>(null)
  const [jsonText, setJsonText] = useState("")
  const [pdfs, setPdfs] = useState<File[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [ack, setAck] = useState(false)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [outcomes, setOutcomes] = useState<Record<number, string> | null>(null)
  const [creating, setCreating] = useState<string | null>(null)

  const pdfByName = useMemo(() => {
    const m = new Map<string, File>()
    for (const f of pdfs) m.set(basename(f.name).toLowerCase(), f)
    return m
  }, [pdfs])
  const oversized = pdfs.filter((f) => f.size > MAX_PDF_BYTES).map((f) => f.name)

  async function check(matches?: Record<string, number | null>) {
    setError(null)
    setOutcomes(null)
    const text = jsonFile ? await jsonFile.text() : jsonText
    if (!text) {
      setError("Choose the JSON file first.")
      return
    }
    setJsonText(text)
    setChecking(true)
    try {
      const res = await previewPayslipImport({ jsonText: text, pdfNames: pdfs.map((f) => f.name), matches })
      if (!res.ok) setError(res.error)
      else setPreview(res)
    } catch {
      setError("Couldn't check the files. Try again.")
    } finally {
      setChecking(false)
    }
  }

  function setMatch(key: string, value: string) {
    if (!preview) return
    const next = { ...preview.matches, [key]: value === "" ? null : Number(value) }
    void check(next)
  }

  const c = preview?.classification
  const hasFileIssues = !!c && (c.fileErrors.length > 0 || c.fileWarnings.length > 0 || c.extraPdfs.length > 0)
  const blockedBy = writeBlock ?? preview?.writeBlock ?? null
  const canConfirm =
    !!c && c.canCommit && c.counts.create > 0 && !blockedBy && !running && !outcomes && (!hasFileIssues || ack) && oversized.length === 0

  async function confirm() {
    if (!preview || !c) return
    setRunning(true)
    setError(null)
    const raw = JSON.parse(jsonText) as { count?: number; payslips: unknown[] }
    const start = await startPayslipImportBatch({
      fileName: jsonFile?.name ?? "payslips.json",
      headerCount: typeof raw.count === "number" ? raw.count : null,
    })
    if (!start.ok) {
      setError(start.error)
      setRunning(false)
      return
    }
    const todo = c.rows.filter((r) => r.status === "create")
    const result: Record<number, string> = {}
    for (const r of c.rows) if (r.status !== "create") result[r.index] = `skipped: ${STATUS_LABEL[r.status].toLowerCase()}`
    setProgress({ done: 0, total: todo.length })
    for (const [i, r] of todo.entries()) {
      const file = r.pdfName ? pdfByName.get(r.pdfName.toLowerCase()) : undefined
      if (!file || r.barberId == null) {
        result[r.index] = "error: PDF or employee missing"
        continue
      }
      const fd = new FormData()
      fd.set("batchId", String(start.batchId))
      fd.set("index", String(r.index))
      fd.set("row", JSON.stringify(raw.payslips[r.index]))
      fd.set("barberId", String(r.barberId))
      fd.set("pdf", file)
      try {
        const res = await importPayslipRow(fd)
        result[r.index] = res.reason ? `${res.status}: ${res.reason}` : res.status
      } catch {
        result[r.index] = "error: upload failed"
      }
      setProgress({ done: i + 1, total: todo.length })
    }
    await finishPayslipImportBatch({ batchId: start.batchId, outcomes: result })
    setOutcomes(result)
    setRunning(false)
  }

  const createdCount = outcomes ? Object.values(outcomes).filter((v) => v === "created").length : 0

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-5 p-5">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">1. Choose the files</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Pick the payslips JSON and every payslip PDF together. PDFs are matched to rows by file name. Nothing is saved
            until you confirm.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="imp-json" className="flex items-center gap-1.5">
              <FileJson className="size-4" aria-hidden /> Payslips JSON
            </Label>
            <Input
              id="imp-json"
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                setJsonFile(e.target.files?.[0] ?? null)
                setPreview(null)
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="imp-pdfs" className="flex items-center gap-1.5">
              <FileStack className="size-4" aria-hidden /> Payslip PDFs
            </Label>
            <Input
              id="imp-pdfs"
              type="file"
              accept="application/pdf"
              multiple
              onChange={(e) => {
                setPdfs(Array.from(e.target.files ?? []))
                setPreview(null)
              }}
            />
            <p className="text-xs text-muted-foreground">{pdfs.length ? `${pdfs.length} PDFs chosen` : "Select all of them at once"}</p>
          </div>
        </div>
        {oversized.length > 0 && (
          <p role="alert" className="text-sm text-destructive">
            {`Over 3 MB, can't be stored: ${oversized.join(", ")}`}
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button onClick={() => check(preview?.matches)} disabled={checking || !jsonFile} className="w-full sm:w-auto">
            {checking && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {preview ? "Check again" : "Check files"}
          </Button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </Card>

      {preview && c && (
        <>
          <Card className="flex flex-col gap-5 p-5">
            <div className="flex flex-col gap-1">
              <h2 className="text-base font-semibold text-foreground">2. Match employees</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Only exact full-name matches are filled in for you. Check each one; pick the existing record or create one
                for someone who has never had a record.
              </p>
            </div>
            <ul className="flex flex-col divide-y divide-border">
              {preview.employees.map((e) => {
                const chosen = preview.matches[e.key]
                const suggested = new Set(preview.suggestions[e.key] ?? [])
                const ordered = [
                  ...preview.people.filter((p) => suggested.has(p.id)),
                  ...preview.people.filter((p) => !suggested.has(p.id)),
                ]
                return (
                  <li key={e.key} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                      <div className="flex flex-col">
                        <span className="font-medium text-foreground">{e.label}</span>
                        <span className="text-xs text-muted-foreground">{`${e.rows} payslip${e.rows === 1 ? "" : "s"} in file`}</span>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <label htmlFor={`m-${e.key}`} className="sr-only">{`Record for ${e.label}`}</label>
                        <select
                          id={`m-${e.key}`}
                          value={chosen ?? ""}
                          onChange={(ev) => setMatch(e.key, ev.target.value)}
                          disabled={checking || running}
                          className="h-9 min-w-64 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                        >
                          <option value="">Not matched</option>
                          {ordered.map((p) => (
                            <option key={p.id} value={p.id}>
                              {`${suggested.has(p.id) ? "Suggested: " : ""}${p.name}${p.site ? ` · ${p.site}` : ""}${p.active ? "" : " · inactive"}${p.hasLogin ? " · has login" : ""}`}
                            </option>
                          ))}
                        </select>
                        {chosen == null && (
                          <Button variant="outline" size="sm" onClick={() => setCreating(creating === e.key ? null : e.key)}>
                            <UserPlus className="size-4" aria-hidden />
                            Create record
                          </Button>
                        )}
                      </div>
                    </div>
                    {creating === e.key && (
                      <CreatePersonForm
                        name={e.label}
                        sites={sites}
                        onCreated={(id) => {
                          setCreating(null)
                          void check({ ...preview.matches, [e.key]: id })
                        }}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          </Card>

          <Card className="flex flex-col gap-5 p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex flex-col gap-1">
                <h2 className="text-base font-semibold text-foreground">3. Review</h2>
                <p className="text-sm text-muted-foreground">{`${c.rows.length} rows · ${pdfs.length} PDFs`}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => downloadText("payslip-import-report.csv", buildReportCsv(c, outcomes ?? undefined))}
                className="w-full sm:w-auto"
              >
                <Download className="size-4" aria-hidden />
                Download report (CSV)
              </Button>
            </div>

            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {(Object.keys(STATUS_LABEL) as RowStatus[]).map((s) => (
                <div key={s} className="flex flex-col gap-0.5 rounded-md border border-border p-3">
                  <dt className="text-xs text-muted-foreground">{STATUS_LABEL[s]}</dt>
                  <dd className="text-xl font-semibold tabular-nums text-foreground">{c.counts[s]}</dd>
                </div>
              ))}
            </dl>

            {hasFileIssues && (
              <div className="flex flex-col gap-2 rounded-md border border-border bg-muted p-4 text-sm">
                <p className="font-medium text-foreground">File checks</p>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
                  {c.fileErrors.map((m) => (
                    <li key={m} className="text-destructive">
                      {m}
                    </li>
                  ))}
                  {c.fileWarnings.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                  {c.extraPdfs.length > 0 && <li>{`PDFs not used by any row: ${c.extraPdfs.join(", ")}`}</li>}
                </ul>
                {c.fileErrors.length === 0 && (
                  <label className="flex items-center gap-2 text-foreground">
                    <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="size-4 accent-primary" />
                    {"I've checked these and want to continue"}
                  </label>
                )}
              </div>
            )}

            <div className="-mx-5 overflow-x-auto px-5">
              <table className="w-full min-w-[760px] text-sm">
                <caption className="sr-only">Import preview, one row per payslip</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Row</th>
                    <th className="py-2 pr-3 font-medium">Employee</th>
                    <th className="py-2 pr-3 font-medium">Tax week</th>
                    <th className="py-2 pr-3 font-medium">Paid</th>
                    <th className="py-2 pr-3 text-right font-medium">Net</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {c.rows.map((r) => (
                    <tr key={r.index} className="border-b border-border align-top last:border-0">
                      <td className="py-2 pr-3 tabular-nums text-muted-foreground">{r.index + 1}</td>
                      <td className="py-2 pr-3 text-foreground">{r.employee || "—"}</td>
                      <td className="py-2 pr-3 text-foreground">{r.taxYear ? `${r.taxYear} · ${r.taxWeek}` : "—"}</td>
                      <td className="py-2 pr-3 text-muted-foreground">{r.payDate ?? "—"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-foreground">
                        {r.netPay != null ? fmtMoney(r.netPay / 100) : "—"}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge variant={STATUS_VARIANT[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                        {outcomes?.[r.index] && <p className="mt-1 text-xs text-muted-foreground">{outcomes[r.index]}</p>}
                      </td>
                      <td className="py-2 text-xs leading-relaxed">
                        {r.reasons.map((m) => (
                          <p key={m} className="text-foreground">
                            {m}
                          </p>
                        ))}
                        {r.warnings.map((m) => (
                          <p key={m} className="text-muted-foreground">{`Warning: ${m}`}</p>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="flex flex-col gap-4 p-5">
            <h2 className="text-base font-semibold text-foreground">4. Confirm</h2>
            {outcomes ? (
              <p role="status" className="flex items-center gap-2 text-sm text-foreground">
                <CheckCircle2 className="size-4 text-primary" aria-hidden />
                {`Import finished: ${createdCount} created. Download the report for the per-row outcome.`}
              </p>
            ) : (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {`${c.counts.create} payslip${c.counts.create === 1 ? "" : "s"} will be added. Duplicates are skipped, never loaded twice. Rows that aren't ready are left out and can be imported later by re-running the same files.`}
              </p>
            )}
            {blockedBy && <p className="text-sm font-medium text-foreground">{blockedBy}</p>}
            {running && (
              <p role="status" className="text-sm text-muted-foreground">{`Saving ${progress.done} of ${progress.total}…`}</p>
            )}
            <Button onClick={confirm} disabled={!canConfirm} className="w-full sm:w-auto sm:self-start">
              {running && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {`Import ${c.counts.create} payslip${c.counts.create === 1 ? "" : "s"}`}
            </Button>
          </Card>
        </>
      )}
    </div>
  )
}

function CreatePersonForm({ name, sites, onCreated }: { name: string; sites: Site[]; onCreated: (id: number) => void }) {
  const [state, action, pending] = useActionState<PersonFormState, FormData>(createHistoricalPerson, {})
  const handled = useRef<number | null>(null)
  useEffect(() => {
    if (state.ok && state.id && handled.current !== state.id) {
      handled.current = state.id
      onCreated(state.id)
    }
  }, [state, onCreated])
  const id = name.replace(/\W/g, "")
  return (
    <form action={action} className="flex flex-col gap-3 rounded-md border border-border bg-muted p-4">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Creates an inactive record with no login, so it can only be seen by HR (and by them, if they are ever given a
        login and linked to it).
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`np-name-${id}`}>Full name</Label>
          <Input id={`np-name-${id}`} name="name" defaultValue={name} required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`np-site-${id}`}>Site</Label>
          <select
            id={`np-site-${id}`}
            name="siteId"
            required
            defaultValue=""
            className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
          >
            <option value="" disabled>
              Choose
            </option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`np-start-${id}`}>Start date</Label>
          <Input id={`np-start-${id}`} name="startDate" type="date" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`np-leave-${id}`}>Leaving date</Label>
          <Input id={`np-leave-${id}`} name="leavingDate" type="date" />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" name="isApprentice" defaultChecked className="size-4 accent-primary" />
        Apprentice
      </label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="submit" size="sm" disabled={pending} className="w-full sm:w-auto">
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Create record
        </Button>
        {state.error && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
      </div>
    </form>
  )
}
