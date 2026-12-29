import Link from "next/link"
import { ExternalLink, FileText } from "lucide-react"
import {
  AGENDA_STATE_LABEL,
  DOC_LABEL,
  SECTIONS,
  agendaState,
  fmtUk,
  stateOfPlay,
  type DocKind,
  type Instance,
} from "@/lib/leaders-meeting/meeting-shared"
import type { AppRecord, MinutesRecord } from "@/lib/leaders-meeting/store"
import { ukDate } from "@/lib/dates-shared"

const DOC_HINT: Record<DocKind, string> = {
  agenda: "Placed in Google Drive by Martin's Muse. Cosmin's Muse distributes it to the leaders.",
  minutes: "Placed in Google Drive by Muse after the meeting and linked with the minutes submission.",
}

export function DriveDocuments({ instance }: { instance: Instance }) {
  const docs: { kind: DocKind; url: string | null }[] = [
    { kind: "agenda", url: instance.agendaDocUrl },
    { kind: "minutes", url: instance.minutesDocUrl },
  ]
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {docs.map((d) => (
        <li key={d.kind} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
          <div className="flex items-center gap-2">
            <FileText className="size-4 text-muted-foreground" aria-hidden />
            <span className="text-sm font-medium text-foreground">{DOC_LABEL[d.kind]}</span>
            <span className="ml-auto rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">Google Drive</span>
          </div>
          {d.url ? (
            <a href={d.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline">
              Open in Drive <ExternalLink className="size-3.5" aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">Not linked yet.</p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">{DOC_HINT[d.kind]}</p>
        </li>
      ))}
    </ul>
  )
}

export function AgendaStatus({ instance }: { instance: Instance }) {
  const state = agendaState(instance)
  return (
    <p className="text-sm text-muted-foreground">
      <span className="font-medium text-foreground">{AGENDA_STATE_LABEL[state]}</span>
      {instance.agenda && <> &middot; version {instance.agendaVersion}, generated {fmtUk(instance.agenda.generatedAt)}</>}
      {instance.snapshotAt && <> &middot; frozen at start {fmtUk(instance.snapshotAt)}</>}
    </p>
  )
}

export function AgendaContents({ instance }: { instance: Instance }) {
  const agenda = instance.snapshot ?? instance.agenda
  if (!agenda) return <p className="text-sm text-muted-foreground">The agenda is generated when the meeting is created.</p>
  const play = stateOfPlay(agenda)
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {play.items} items &middot; {play.totalOverdue} overdue &middot; {play.decisionsWaiting} decisions waiting &middot; {play.escalations} escalated to Cosmin
      </p>
      {SECTIONS.map((s) => {
        const items = agenda.items.filter((i) => i.section === s.key)
        return (
          <div key={s.key} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              {s.title} <span className="font-normal text-muted-foreground">({items.length})</span>
            </h3>
            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing this week.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
                {items.map((i) => (
                  <li key={i.id} className="flex flex-col gap-1 p-3 md:flex-row md:items-center md:gap-4">
                    <span className="text-sm text-foreground md:flex-1">{i.title}</span>
                    <span className="text-xs text-muted-foreground">{i.owner.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {i.dueDate ? `Due ${ukDate(i.dueDate)}` : "No due date"}
                      {i.daysOverdue > 0 && ` · ${i.daysOverdue} days overdue`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
      })}
    </div>
  )
}

const RECORD_LABEL: Record<AppRecord["kind"], string> = { action: "Action", raid: "RAID item", decision: "Decision" }

export function InAppRecords({ records, minutes }: { records: AppRecord[]; minutes: MinutesRecord[] }) {
  return (
    <div className="flex flex-col gap-3">
      {minutes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No minutes submitted yet. Actions, RAID and decision updates appear here once Muse submits the minutes.</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {minutes.length} minutes submission{minutes.length === 1 ? "" : "s"}, latest {fmtUk(minutes[minutes.length - 1].submittedAt)}.
        </p>
      )}
      {records.length > 0 && (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {records.map((r) => (
            <li key={`${r.kind}-${r.id}-${r.change}`} className="flex flex-col gap-1 p-3 md:flex-row md:items-center md:gap-4">
              <span className="w-24 text-xs font-medium text-muted-foreground">{RECORD_LABEL[r.kind]}</span>
              {r.href ? (
                <Link href={r.href} className="text-sm text-foreground underline-offset-4 hover:underline md:flex-1">{r.label}</Link>
              ) : (
                <span className="text-sm text-foreground md:flex-1">{r.label}</span>
              )}
              <span className="text-xs text-muted-foreground">{r.change}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
