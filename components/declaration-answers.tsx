import { DECLARATION_QUESTIONS, questionText } from "@/lib/declarations-shared"
import type { DeclarationRecord } from "@/lib/declarations"

export function DeclarationAnswersView({
  record,
  title,
  compareTo,
}: {
  record: DeclarationRecord
  title: string
  compareTo?: DeclarationRecord | null
}) {
  const submitted = new Date(record.submittedAt).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs font-medium text-muted-foreground">
        {title} · {record.submittedByName} · {submitted}
        {record.late && <span className="ml-2 font-semibold text-destructive">Late</span>}
      </p>
      <ul className="flex flex-col gap-2">
        {DECLARATION_QUESTIONS.map((q) => {
          const a = record.answers[q.key]
          const concern = a === q.concernAnswer
          const differs = compareTo && compareTo.answers[q.key] && compareTo.answers[q.key] !== a
          return (
            <li key={q.key} className="flex items-start justify-between gap-3 rounded-md bg-secondary px-3 py-2">
              <span className="text-sm leading-relaxed text-foreground">{questionText(q, record.role)}</span>
              <span
                className={`shrink-0 text-sm font-semibold ${concern || differs ? "text-destructive" : "text-foreground"}`}
              >
                {a === "yes" ? "Yes" : "No"}
                {differs && <span className="sr-only"> (different from the other answer)</span>}
              </span>
            </li>
          )
        })}
      </ul>
      {record.answers.comment && (
        <p className="rounded-md border border-border px-3 py-2 text-sm leading-relaxed text-foreground">
          {record.answers.comment}
        </p>
      )}
    </div>
  )
}
