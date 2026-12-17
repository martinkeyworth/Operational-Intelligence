import Link from "next/link"
import { cn } from "@/lib/utils"
import { fmtDay } from "@/components/raid/frame"
import {
  AGENDA_SECTIONS,
  EXCEPTION_LABEL,
  verifySnapshot,
  type Agenda,
  type CadenceException,
  type CadenceWeek,
  type MeetingKpis,
} from "@/lib/raid/meeting-shared"

const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))

export function Provenance({ asOf, source, extra }: { asOf: string; source: string; extra?: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      Source: {source}. As of {fmtTime(asOf)}.{extra ? ` ${extra}` : ""}
    </p>
  )
}

export function AgendaView({ agenda, frozen }: { agenda: Agenda; frozen: boolean }) {
  const intact = verifySnapshot(agenda)
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1 rounded-md border border-border bg-muted px-4 py-3 text-sm text-foreground">
        <p className="font-medium">
          {frozen ? "Frozen agenda snapshot" : "Live agenda (not frozen yet)"} for the meeting on {fmtDay(agenda.meetingDate)}
        </p>
        <Provenance
          asOf={agenda.asOf}
          source={agenda.source}
          extra={`Changes since ${fmtTime(agenda.since)}. Next meeting ${fmtDay(agenda.nextMeeting)}. Checksum ${agenda.checksum}${frozen ? (intact ? " (verified)" : " (DOES NOT MATCH)") : ""}.`}
        />
        {agenda.filtered && <p className="text-xs text-muted-foreground">Showing only the lines for your area and items.</p>}
      </div>
      <ol className="flex flex-col gap-5">
        {agenda.sections.map((s, n) => {
          const hint = AGENDA_SECTIONS.find((x) => x.key === s.key)?.hint
          return (
            <li key={s.key} className="flex flex-col gap-2">
              <div className="flex flex-col gap-0.5">
                <h3 className="text-base font-semibold text-foreground">
                  {n + 1}. {s.title} <span className="font-normal text-muted-foreground">({s.entries.length})</span>
                </h3>
                {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
              </div>
              {s.entries.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing this week.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                  {s.entries.map((e) => (
                    <li key={e.key} className="flex flex-col gap-1 px-3 py-2 text-sm">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        {e.ref && e.itemId != null ? (
                          <Link href={`/raid/${e.itemId}`} className="font-mono text-xs text-muted-foreground underline-offset-2 hover:underline">
                            {e.ref}
                          </Link>
                        ) : null}
                        <span className="font-medium text-foreground">{e.title}</span>
                        {e.owner && <span className="text-xs text-muted-foreground">Owner: {e.owner}</span>}
                      </div>
                      <p className="leading-relaxed text-muted-foreground">{e.detail}</p>
                      {e.lines && e.lines.length > 0 && (
                        <ul className="flex flex-col gap-1 pl-3">
                          {e.lines.map((l) => (
                            <li key={l.itemId} className="flex flex-col text-xs">
                              <span className="text-foreground">
                                <span className="font-mono text-muted-foreground">{l.ref}</span> {l.title}
                              </span>
                              {l.changes.length > 0 && <span className="text-muted-foreground">Changed: {l.changes.join(" / ")}</span>}
                              {l.mustUpdate && <span className="text-destructive">{l.mustUpdate}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

const STATUS_LABEL: Record<CadenceWeek["status"], string> = {
  held: "Held on time",
  late: "Held late",
  missed: "Missed",
  "not-held-yet": "Not held yet",
  upcoming: "Upcoming",
}

const delta = (n: number | null) => (n == null ? "—" : n > 0 ? `+${n}` : String(n))
const yes = (b: boolean) => (b ? "Yes" : "No")

export function CadenceTable({ weeks }: { weeks: CadenceWeek[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[720px] text-sm">
        <caption className="sr-only">Weekly RAID meeting cadence</caption>
        <thead className="bg-muted text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Week of</th>
            <th scope="col" className="px-3 py-2 font-medium">Status</th>
            <th scope="col" className="px-3 py-2 font-medium">Agenda</th>
            <th scope="col" className="px-3 py-2 font-medium">Minutes</th>
            <th scope="col" className="px-3 py-2 font-medium">Decisions</th>
            <th scope="col" className="px-3 py-2 font-medium">Actions</th>
            <th scope="col" className="px-3 py-2 font-medium">Overdue change</th>
            <th scope="col" className="px-3 py-2 font-medium">Escalation change</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {weeks.map((w) => (
            <tr key={w.weekOf}>
              <td className="px-3 py-2">
                {w.meetingId ? (
                  <Link href={`/raid/meetings/${w.meetingId}`} className="underline-offset-2 hover:underline">
                    {fmtDay(w.weekOf)}
                  </Link>
                ) : (
                  fmtDay(w.weekOf)
                )}
              </td>
              <td className={cn("px-3 py-2", (w.status === "missed" || w.status === "not-held-yet" || w.status === "late") && "font-medium text-destructive")}>
                {STATUS_LABEL[w.status]}
                {w.heldOn && w.status !== "held" ? ` (${fmtDay(w.heldOn)})` : ""}
              </td>
              <td className="px-3 py-2">{yes(w.agenda)}</td>
              <td className={cn("px-3 py-2", w.heldOn && !w.minutes && "text-destructive")}>{yes(w.minutes)}</td>
              <td className="px-3 py-2">{w.decisions}</td>
              <td className="px-3 py-2">
                {w.actions}
                {w.pendingOutcomes ? <span className="text-muted-foreground"> ({w.pendingOutcomes} to confirm)</span> : null}
              </td>
              <td className="px-3 py-2">{delta(w.overdueDelta)}</td>
              <td className="px-3 py-2">{delta(w.escalationDelta)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ExceptionList({ exceptions }: { exceptions: CadenceException[] }) {
  if (!exceptions.length) return <p className="text-sm text-muted-foreground">No cadence exceptions.</p>
  return (
    <ul role="list" className="flex flex-col gap-2">
      {exceptions.map((e) => (
        <li key={`${e.weekOf}-${e.kind}`} className="flex flex-col gap-0.5 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <span className="font-medium">
            {EXCEPTION_LABEL[e.kind]}: week of {fmtDay(e.weekOf)}
          </span>
          <span>{e.detail} Raised to Cosmin and Martin.</span>
        </li>
      ))}
    </ul>
  )
}

export function KpiGrid({ k }: { k: MeetingKpis }) {
  const tiles: [string, string][] = [
    ["Held on cadence", `${k.heldOnCadence} of ${k.weeksDue}`],
    ["Held late / missed", `${k.heldLate} / ${k.missed}`],
    ["Weeks with minutes", `${k.minutesCaptured} of ${k.weeksDue}`],
    ["Agenda items cleared", k.clearedFromWeek ? `${k.agendaItemsCleared} of ${k.agendaItems}` : "—"],
    ["Decisions made", String(k.decisionsMade)],
    ["Actions created", String(k.actionsCreated)],
    ["Actions completed", String(k.actionsCompleted)],
    ["Actions overdue", String(k.actionsOverdue)],
  ]
  return (
    <div className="flex flex-col gap-2">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-1 rounded-md border border-border px-3 py-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <Provenance
        asOf={k.asOf}
        source={k.source}
        extra={k.clearedFromWeek ? `Cleared = items on the w/c ${fmtDay(k.clearedFromWeek)} agenda no longer in the same section today. All figures derived; none typed.` : "All figures derived; none typed."}
      />
    </div>
  )
}
