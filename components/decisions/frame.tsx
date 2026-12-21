import Link from "next/link"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import type { AccessUser } from "@/lib/access-types"
import { NOTIFICATIONS_DISABLED, STATUS_LABEL, type DecisionStatus } from "@/lib/decisions/decision-shared"
import type { StoreMode } from "@/lib/decisions/store"
import { cn } from "@/lib/utils"

const TABS = [
  { href: "/decisions", label: "Decision queue" },
  { href: "/decisions/board", label: "Board decision log" },
]

export function DecisionsFrame({
  user,
  allowed,
  title,
  subtitle,
  active,
  mode,
  simulated,
  children,
}: {
  user: AccessUser
  allowed: boolean
  title: string
  subtitle?: string
  active?: string
  mode: StoreMode
  simulated: string | null
  children: React.ReactNode
}) {
  if (!allowed)
    return <AccessNotice user={user} meta="Decisions" title={title} reason="Decisions are for the functional leaders (Cosmin, Luke, Mario, Ravi) and the board." />
  return (
    <AppShell user={user}>
      <PageHeader meta={<Link href="/decisions" className="hover:underline">Decisions (preview)</Link>} title={title} subtitle={subtitle} />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <nav aria-label="Decisions" className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <Link
              key={t.href}
              href={simulated ? `${t.href}?asOf=${simulated}` : t.href}
              aria-current={active === t.href ? "page" : undefined}
              className={cn(
                "rounded-md border px-3 py-1.5 text-sm",
                active === t.href ? "border-foreground bg-foreground text-background" : "border-border text-foreground hover:bg-muted",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="flex flex-col gap-1 rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
          <p>
            <strong>Preview.</strong> Every decision here is a preview seed (21 Dec 2026). {NOTIFICATIONS_DISABLED}
          </p>
          {mode === "sandbox" && <p>Decisions you make are kept only in your own browser sandbox — nothing is written to the database.</p>}
          {simulated && (
            <p>
              Showing status as if today were <strong>{simulated}</strong> (simulation for review only).{" "}
              <Link href={active ?? "/decisions"} className="underline">
                Back to today
              </Link>
            </p>
          )}
        </div>
        {children}
      </div>
    </AppShell>
  )
}

export function StatusPill({ status }: { status: DecisionStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium",
        status === "escalated" && "border-destructive bg-destructive text-destructive-foreground",
        status === "overdue" && "border-destructive text-destructive",
        status === "pending" && "border-border text-muted-foreground",
        status === "decided" && "border-foreground bg-foreground text-background",
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  )
}

export const fmtDate = (ymd: string | null) =>
  ymd ? new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "Not set"
export const fmtAt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })
