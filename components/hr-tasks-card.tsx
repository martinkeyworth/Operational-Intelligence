import Link from "next/link"
import { Card } from "@/components/ui/card"
import type { HrTask } from "@/lib/hr-tasks"

export function HrTasksCard({ tasks }: { tasks: HrTask[] }) {
  if (!tasks.length) return null
  return (
    <Card className="flex flex-col gap-3 border-primary/50 p-5">
      <h2 className="text-base font-semibold text-foreground">
        To do <span className="text-muted-foreground">({tasks.length})</span>
      </h2>
      <ul className="flex flex-col gap-2">
        {tasks.map((t) => (
          <li key={t.key}>
            <Link
              href={t.href}
              className="flex min-h-11 items-center justify-between gap-3 rounded-md bg-secondary px-3 py-2"
            >
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">{t.label}</span>
                {t.detail && <span className="text-xs text-muted-foreground">{t.detail}</span>}
              </span>
              {t.overdue ? (
                <span className="shrink-0 text-xs font-semibold text-destructive">Overdue</span>
              ) : (
                <span className="text-sm text-muted-foreground" aria-hidden="true">{"›"}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
