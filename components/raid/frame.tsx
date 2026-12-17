import Link from "next/link"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import type { AccessUser } from "@/lib/access-types"
import { cn } from "@/lib/utils"
import { STATE_LABEL, type Level, type RaidState } from "@/lib/raid/raid-shared"

const TABS = [
  { href: "/raid", label: "Register" },
  { href: "/raid/review", label: "Review cadence" },
  { href: "/raid/meetings", label: "Weekly meeting" },
  { href: "/raid/meetings/loop", label: "Weekly loop" },
  { href: "/raid/new", label: "Raise an item" },
]

export function RaidFrame({
  user,
  allowed,
  title,
  subtitle,
  active,
  mode,
  children,
}: {
  user: AccessUser
  allowed: boolean
  title: string
  subtitle?: string
  active?: string
  mode: "live" | "synthetic"
  children: React.ReactNode
}) {
  if (!allowed) return <AccessNotice user={user} meta="RAID" title={title} reason="RAID is for area owners, leadership and site managers for their own sites." />
  return (
    <AppShell user={user}>
      <PageHeader meta={<Link href="/raid" className="hover:underline">RAID</Link>} title={title} subtitle={subtitle} />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <nav aria-label="RAID" className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <Link
              key={t.href}
              href={t.href}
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
        {mode === "synthetic" && (
          <div role="note" className="flex flex-col gap-1 rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
            <p className="font-medium">Preview: synthetic examples only.</p>
            <p>
              Every item below is made up to show the new rules. Forms run the real checks on the server but save nothing. The existing RAID log is untouched
              and still readable in Governance until the reset is approved.
            </p>
          </div>
        )}
        {children}
      </div>
    </AppShell>
  )
}

const BAD_STATES = new Set<RaidState>(["decision-pending", "reopened"])

export function StatePill({ state }: { state: RaidState }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium",
        state === "closed" || state === "merged" ? "border-border bg-muted text-muted-foreground" : BAD_STATES.has(state) ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/30 bg-primary/10 text-primary",
      )}
    >
      {STATE_LABEL[state]}
    </span>
  )
}

export function LevelText({ level }: { level: Level | null }) {
  if (!level) return <span className="text-muted-foreground">—</span>
  return <span className={cn("capitalize", (level === "high" || level === "critical") && "font-medium text-destructive")}>{level}</span>
}

export const fmtDay = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${iso}T00:00:00Z`)) : "—"
