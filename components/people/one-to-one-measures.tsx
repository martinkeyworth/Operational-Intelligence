import { fmtChange, fmtValue, shortDate, weekLabel, type Measure } from "@/lib/one-to-one-measures-shared"
import type { OneToOneMeasures } from "@/lib/one-to-one-measures"

function changeTone(m: Measure, v: number | null): string {
  if (v === null || Math.round(v) === 0) return "text-muted-foreground"
  const better = m.lowerIsBetter ? v < 0 : v > 0
  return better ? "text-primary" : "text-destructive"
}

function Row({ m }: { m: Measure }) {
  if (m.state !== "ok") {
    return (
      <tr className="border-t border-border align-top">
        <th scope="row" className="px-4 py-3 text-left font-medium text-foreground">
          {m.label}
        </th>
        <td colSpan={5} className="px-4 py-3 text-muted-foreground">
          {m.reason}
          {m.extra.length ? <span className="block text-xs">{m.extra.join(" · ")}</span> : null}
        </td>
      </tr>
    )
  }
  return (
    <tr className="border-t border-border align-top">
      <th scope="row" className="px-4 py-3 text-left font-medium text-foreground">
        {m.label}
        <span className="block text-xs font-normal leading-relaxed text-muted-foreground">{m.period}</span>
      </th>
      <td className="px-4 py-3">
        <span className="font-medium text-foreground">{fmtValue(m.unit, m.thisWeek?.value ?? null)}</span>
        <span className="block text-xs text-muted-foreground">
          {m.thisWeek?.label} · {m.thisWeek?.detail}
        </span>
      </td>
      <td className="px-4 py-3">
        {m.lastWeek ? (
          <>
            <span className="text-foreground">{fmtValue(m.unit, m.lastWeek.value)}</span>
            <span className="block text-xs text-muted-foreground">
              {m.lastWeek.label} · {m.lastWeek.detail}
            </span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">{m.wowNote}</span>
        )}
      </td>
      <td className={`px-4 py-3 font-medium ${changeTone(m, m.change)}`}>{m.lastWeek ? fmtChange(m.unit, m.change) : "—"}</td>
      <td className="px-4 py-3">
        <span className="block text-xs text-muted-foreground">{m.runningLabel}</span>
        <span className="text-foreground">{m.running}</span>
        {m.extra.map((e) => (
          <span key={e} className="block text-xs leading-relaxed text-muted-foreground">
            {e}
          </span>
        ))}
      </td>
      <td className="px-4 py-3">
        {m.sinceLastOneToOne ? (
          <>
            <span className={`font-medium ${changeTone(m, m.sinceLastOneToOne.change)}`}>{fmtChange(m.unit, m.sinceLastOneToOne.change)}</span>
            <span className="block text-xs text-muted-foreground">
              {m.sinceLastOneToOne.then} then → {m.sinceLastOneToOne.now} now
            </span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">No earlier figure</span>
        )}
      </td>
    </tr>
  )
}

export function OneToOneMeasuresTable({ data }: { data: OneToOneMeasures }) {
  const notes = data.measures.filter((m) => m.state === "ok" && m.note).map((m) => ({ key: m.key, label: m.label, note: m.note! }))
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Measures — week on week</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">
        This week = {weekLabel(data.weekEnding)} (last completed week). Booksy measures use the week of their dated snapshot.
        Previous 1-2-1: {data.previousOneToOne ? shortDate(data.previousOneToOne) + " " + data.previousOneToOne.slice(0, 4) : "none completed"}.
      </p>
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Measure</th>
              <th scope="col" className="px-4 py-2 font-medium">This week</th>
              <th scope="col" className="px-4 py-2 font-medium">Last week</th>
              <th scope="col" className="px-4 py-2 font-medium">Change</th>
              <th scope="col" className="px-4 py-2 font-medium">Running total</th>
              <th scope="col" className="px-4 py-2 font-medium">Since last 1-2-1</th>
            </tr>
          </thead>
          <tbody>
            {data.measures.map((m) => (
              <Row key={`${m.key}-${m.label}`} m={m} />
            ))}
          </tbody>
        </table>
      </div>
      {notes.length ? (
        <ul className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
          {notes.map((n) => (
            <li key={n.key}>
              <span className="font-medium text-foreground">{n.label}:</span> {n.note}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
