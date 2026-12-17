import Link from "next/link"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import type { AccessUser } from "@/lib/access-types"
import { STAGE11_MIGRATION_PENDING, stage11SchemaReady } from "@/lib/feeds/schema"
import { previewWriteBlock } from "@/lib/payslip-schema"
import { canSeeFeedHealth } from "@/lib/feeds/access-shared"
import { cn } from "@/lib/utils"

const TABS = [
  { href: "/feeds", label: "KPIs" },
  { href: "/feeds/sources", label: "Sources" },
  { href: "/feeds/queue", label: "Queue health", health: true },
]

/** Shared shell for /feeds: page guard, honest banners, tabs. */
export async function FeedsFrame({
  user,
  allowed,
  title,
  subtitle,
  active,
  children,
}: {
  user: AccessUser
  allowed: boolean
  title: string
  subtitle?: string
  active?: string
  children: React.ReactNode
}) {
  if (!allowed)
    return <AccessNotice user={user} meta="Data feeds" title={title} reason="Data feeds are for each area owner (Mario, Ravi, Luke, Cosmin, Martin)." />
  const ready = await stage11SchemaReady()
  const preview = previewWriteBlock()
  const tabs = TABS.filter((t) => !t.health || canSeeFeedHealth(user))
  return (
    <AppShell user={user}>
      <PageHeader meta={<Link href="/feeds" className="hover:underline">Data feeds</Link>} title={title} subtitle={subtitle} />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <nav aria-label="Data feeds" className="flex flex-wrap gap-2">
          {tabs.map((t) => (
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
        {(!ready || preview) && (
          <div className="flex flex-col gap-1 rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
            {!ready && <p>{STAGE11_MIGRATION_PENDING}</p>}
            {preview && <p>This is a preview build. Feed polling, intake writes and manual entry are switched off here.</p>}
          </div>
        )}
        {children}
      </div>
    </AppShell>
  )
}

export function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-foreground text-balance">{title}</h2>
        {description && <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground text-pretty">{description}</p>}
      </div>
      {children}
    </section>
  )
}

const GOOD = new Set(["live", "fresh", "internal"])
const BAD = new Set(["stale", "failing", "manual-expired", "dead-letter", "failed"])

/** Status pill. Good = solid, bad = destructive outline, everything else = muted. */
export function StatusPill({ status, label }: { status: string; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium",
        GOOD.has(status) && "border-primary/30 bg-primary/10 text-primary",
        BAD.has(status) && "border-destructive/40 bg-destructive/10 text-destructive",
        !GOOD.has(status) && !BAD.has(status) && "border-border bg-muted text-muted-foreground",
      )}
    >
      {label}
    </span>
  )
}

export const fmtTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "never"
