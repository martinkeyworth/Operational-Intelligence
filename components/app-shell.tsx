"use client"

import Link from "next/link"
import Image from "next/image"
import { useEffect, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { authClient } from "@/lib/auth-client"
import { cn } from "@/lib/utils"
import { GROUP_BRAND } from "@/lib/brands"
import { buildNavSections, findActiveHref, type NavUser } from "@/lib/nav"
import { Button } from "@/components/ui/button"
import { LogOut, ChevronDown } from "lucide-react"
import { Breadcrumbs, buildCrumbs } from "@/components/breadcrumbs"
import { GlobalSearch } from "@/components/global-search"

type ShellUser = NavUser & {
  name: string
  email: string
  role?: string
}

/** Scroll the active chip of a horizontal strip into view without moving the page. */
function useScrollActiveIntoView(deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const container = ref.current
    if (!container) return
    const el = container.querySelector<HTMLElement>('[data-active="true"]')
    if (!el) return
    const target = el.offsetLeft - container.clientWidth / 2 + el.clientWidth / 2
    container.scrollTo({ left: Math.max(0, target), behavior: "smooth" })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return ref
}

export function AppShell({
  children,
  user,
}: {
  children: React.ReactNode
  user: ShellUser
}) {
  const pathname = usePathname()
  const router = useRouter()

  // Same sections, in the same order, as the front-screen tiles (/start).
  const sections = buildNavSections(user)
  const activeHref = findActiveHref(sections, pathname)
  const crumbs = buildCrumbs(sections, activeHref, pathname)
  const activeSectionId = sections.find((s) =>
    s.items.some((i) => i.href === activeHref),
  )?.id

  // Mobile two-tier strip: sections, then the selected section's items.
  const [mobileSection, setMobileSection] = useState<string>(
    () => activeSectionId ?? "",
  )
  // AppShell doesn't remount on client navigation; keep the strip in sync.
  useEffect(() => {
    setMobileSection(activeSectionId ?? "")
  }, [activeSectionId])
  const mobileItems =
    sections.find((s) => s.id === mobileSection)?.items ?? []

  const [openSections, setOpenSections] = useState<Record<string, boolean>>(
    () => (activeSectionId ? { [activeSectionId]: true } : {}),
  )
  const toggleSection = (id: string) =>
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }))
  useEffect(() => {
    if (activeSectionId) {
      setOpenSections((prev) => ({ ...prev, [activeSectionId]: true }))
    }
  }, [activeSectionId])

  const topStripRef = useScrollActiveIntoView([pathname, mobileSection])
  const subStripRef = useScrollActiveIntoView([pathname, mobileSection])

  const initials = user.name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase()

  const handleSignOut = async () => {
    await authClient.signOut()
    router.push("/sign-in")
    router.refresh()
  }

  const linkClass = (active: boolean) =>
    cn(
      "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
      active
        ? "bg-sidebar-accent text-sidebar-foreground"
        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
    )

  return (
    <div className="min-h-svh bg-background flex">
      {/* Sidebar */}
      <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-border bg-sidebar">
        <Link
          href="/start"
          className="flex items-center gap-3 px-5 h-16 border-b border-border hover:bg-sidebar-accent/40 transition-colors"
          aria-label="LTZ Group — home"
        >
          <Image
            src={GROUP_BRAND.logo || "/placeholder.svg"}
            alt=""
            width={36}
            height={36}
            className="h-9 w-9 rounded-md object-cover"
            priority
          />
          <div className="leading-tight">
            <p className="text-sm font-semibold text-sidebar-foreground">
              LTZ Group
            </p>
            <p className="text-[11px] text-muted-foreground">Governance</p>
          </div>
        </Link>
        <nav
          className="flex-1 px-3 py-4 flex flex-col gap-1 overflow-y-auto"
          aria-label="Main"
        >
          {sections.map((section) => {
            const SectionIcon = section.icon
            const isOpen = openSections[section.id] ?? false
            // Single-item sections render as a direct link, no toggle.
            if (section.items.length === 1) {
              const item = section.items[0]
              const active = item.href === activeHref
              return (
                <Link
                  key={section.id}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={linkClass(active)}
                >
                  <SectionIcon className="h-4 w-4" />
                  {section.title}
                </Link>
              )
            }
            return (
              <div key={section.id} className="flex flex-col">
                <button
                  type="button"
                  onClick={() => toggleSection(section.id)}
                  aria-expanded={isOpen}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    section.id === activeSectionId && !isOpen
                      ? "text-sidebar-foreground"
                      : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                  )}
                >
                  <SectionIcon className="h-4 w-4 shrink-0" />
                  <span className="flex-1 text-left">{section.title}</span>
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 shrink-0 transition-transform",
                      isOpen && "rotate-180",
                    )}
                  />
                </button>
                {isOpen && (
                  <div className="mt-1 flex flex-col gap-1 pl-4">
                    {section.items.map((item, idx) => {
                      const active = item.href === activeHref
                      const Icon = item.icon
                      const showGroup =
                        item.group && item.group !== section.items[idx - 1]?.group
                      return (
                        <div key={item.href} className="flex flex-col gap-1">
                          {showGroup && (
                            <p className="px-3 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/80">
                              {item.group}
                            </p>
                          )}
                          <Link
                            href={item.href}
                            aria-current={active ? "page" : undefined}
                            className={linkClass(active)}
                          >
                            <Icon className="h-4 w-4" />
                            {item.label}
                          </Link>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </nav>
        <div className="border-t border-border p-3">
          <div className="flex items-center gap-3 px-2 py-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-secondary-foreground text-xs font-semibold">
              {initials}
            </div>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-xs font-medium text-sidebar-foreground">
                {user.name}
              </p>
              <p className="truncate text-[11px] text-muted-foreground capitalize">
                {user.role ?? "Viewer"}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground"
              onClick={handleSignOut}
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile top bar */}
        <div className="md:hidden flex items-center justify-between border-b border-border px-4 h-14">
          <Link
            href="/start"
            className="flex items-center gap-2"
            aria-label="LTZ Group — home"
          >
            <Image
              src={GROUP_BRAND.logo || "/placeholder.svg"}
              alt=""
              width={32}
              height={32}
              className="h-8 w-8 rounded-md object-cover"
            />
            <span className="text-sm font-semibold">LTZ Group</span>
          </Link>
          <div className="flex items-center gap-1">
          <GlobalSearch className="w-9 justify-center px-0" />
          <Button
            variant="ghost"
            size="icon"
            onClick={handleSignOut}
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </Button>
          </div>
        </div>
        {/* Mobile section tabs — only the section holding the current page is highlighted. */}
        <nav
          ref={topStripRef}
          aria-label="Main"
          className="relative md:hidden flex gap-1 overflow-x-auto border-b border-border px-2 py-2"
        >
          {sections.map((section) => {
            const SectionIcon = section.icon
            const active = section.id === activeSectionId
            const selected = section.id === mobileSection
            return (
              <Link
                key={section.id}
                href={section.href}
                data-active={active || undefined}
                aria-current={active && section.items.length === 1 ? "page" : undefined}
                onClick={() => setMobileSection(section.id)}
                className={cn(
                  "flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : selected
                      ? "bg-sidebar-accent text-foreground"
                      : "text-muted-foreground",
                )}
              >
                <SectionIcon className="h-4 w-4" />
                {section.shortTitle ?? section.title}
              </Link>
            )
          })}
        </nav>
        {mobileItems.length > 1 && (
          <div
            ref={subStripRef}
            className="relative md:hidden flex items-center gap-1 overflow-x-auto border-b border-border bg-muted/30 px-2 py-2"
          >
            {mobileItems.map((item, idx) => {
              const active = item.href === activeHref
              const Icon = item.icon
              const showGroup =
                item.group && item.group !== mobileItems[idx - 1]?.group
              return (
                <div key={item.href} className="flex shrink-0 items-center gap-1">
                  {showGroup && (
                    <span className="whitespace-nowrap px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/80">
                      {item.group}
                    </span>
                  )}
                  <Link
                    href={item.href}
                    data-active={active || undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium",
                      active
                        ? "bg-sidebar-accent text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </Link>
                </div>
              )
            })}
          </div>
        )}
        <div className="flex items-center gap-3 border-b border-border px-4 py-2 md:h-14 md:px-8">
          <div className="min-w-0 flex-1">
            <Breadcrumbs crumbs={crumbs} />
          </div>
          <GlobalSearch className="hidden md:flex md:w-64" />
        </div>
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  )
}
