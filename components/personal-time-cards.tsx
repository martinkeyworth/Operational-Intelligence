import Link from "next/link"
import { CalendarDays, Camera, ChevronRight, Thermometer } from "lucide-react"
import { MY_HOLIDAYS_HREF, MY_HOLIDAYS_LABEL } from "@/lib/my-holidays-shared"
import { MY_SICKNESS_HREF, MY_SICKNESS_LABEL } from "@/lib/my-sickness-shared"
import { CONTENT_UPLOAD_HREF, CONTENT_UPLOAD_LABEL } from "@/lib/content-upload-shared"

const CARDS = [
  {
    href: MY_HOLIDAYS_HREF,
    label: MY_HOLIDAYS_LABEL,
    detail: "Your balance, book holiday and see your requests.",
    Icon: CalendarDays,
  },
  {
    href: MY_SICKNESS_HREF,
    label: MY_SICKNESS_LABEL,
    detail: "Report sickness and see your own sickness record.",
    Icon: Thermometer,
  },
  {
    href: CONTENT_UPLOAD_HREF,
    label: CONTENT_UPLOAD_LABEL,
    detail: "Send photos and videos of your work to the team, not your own Google storage.",
    Icon: Camera,
  },
] as const

/** Holidays, Sickness and Upload content, shown on every front screen for every user. */
export function PersonalTimeCards({ className = "" }: { className?: string }) {
  return (
    <nav aria-label="Holidays, sickness and content" className={`grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 ${className}`}>
      {CARDS.map(({ href, label, detail, Icon }) => (
        <Link
          key={href}
          href={href}
          className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
        >
          <span className="flex items-start gap-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex flex-col gap-1">
              <span className="text-base font-semibold text-foreground">{label}</span>
              <span className="text-sm leading-relaxed text-muted-foreground">{detail}</span>
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </Link>
      ))}
    </nav>
  )
}
