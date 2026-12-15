import { ArrowUpRight } from "lucide-react"
import { staffLinkHost, type StaffLink } from "@/lib/staff-links-shared"

/** Front-screen "Staff tools" section. Receives links already filtered
 *  for the viewer on the server. */
export function StaffTools({ links }: { links: StaffLink[] }) {
  if (links.length === 0) return null
  return (
    <section aria-labelledby="staff-tools-heading" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="staff-tools-heading" className="text-lg font-semibold">
          Staff tools
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          These open in a new tab. Each service has its own sign-in, separate from LTZ.
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {links.map((link) => (
          <li key={link.id}>
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex h-full items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:border-primary hover:bg-muted"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-semibold">{link.label}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {link.description || staffLinkHost(link.url)}
                </span>
              </span>
              <ArrowUpRight
                className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary"
                aria-hidden
              />
              <span className="sr-only">(external site, opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
