"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import {
  Users,
  Scissors,
  Percent,
  PoundSterling,
  Plane,
  Mail,
  UserCog,
  MessageSquare,
  Wallet,
  ShieldCheck,
  Link2,
  FileText,
} from "lucide-react"

type Tab = { href: string; label: string; icon: typeof Users }

export function AdminTabs({ isOwner, canManagePay }: { isOwner: boolean; canManagePay: boolean }) {
  const pathname = usePathname()

  // People & Barbers are open to all admins; Pay is HR (owners + HR lead);
  // Splits & Email are owner-only.
  const tabs: Tab[] = [
    { href: "/admin/people", label: "People & Access", icon: Users },
    { href: "/admin/barbers", label: "Barbers", icon: Scissors },
    { href: "/people", label: "People", icon: UserCog },
    { href: "/admin/staff-links", label: "Staff links", icon: Link2 },
    ...(canManagePay
      ? [
          { href: "/admin/pay-rates", label: "Hourly Pay", icon: PoundSterling },
          { href: "/admin/wages", label: "Wages", icon: Wallet },
          { href: "/admin/taxassist", label: "TaxAssist payroll", icon: Mail },
          { href: "/admin/holiday", label: "Holiday", icon: Plane },
          { href: "/admin/payslips", label: "Payslips", icon: FileText },
          { href: "/admin/compliance", label: "Compliance", icon: ShieldCheck },
          { href: "/admin/invoice-settings", label: "Invoice settings", icon: FileText },
          { href: "/admin/splits", label: "Profit Split", icon: Percent },
        ]
      : []),
    ...(isOwner
      ? [
          { href: "/admin/email", label: "Email", icon: Mail },
          { href: "/admin/comms", label: "Communications", icon: MessageSquare },
        ]
      : []),
  ]

  return (
    <div className="border-b border-border px-5 md:px-8">
      <nav className="flex gap-1 overflow-x-auto" aria-label="Admin sections">
        {tabs.map((tab) => {
          const active = pathname.startsWith(tab.href)
          const Icon = tab.icon
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition-colors",
                active
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
