export function PageContents({ items }: { items: { href: string; label: string }[] }) {
  if (items.length < 2) return null
  return (
    <nav aria-label="On this page" className="-mx-5 overflow-x-auto px-5 md:mx-0 md:px-0">
      <ul className="flex gap-2">
        <li className="flex shrink-0 items-center pr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          On this page
        </li>
        {items.map((i) => (
          <li key={i.href} className="shrink-0">
            <a
              href={i.href}
              className="inline-flex min-h-9 items-center whitespace-nowrap rounded-full border border-border px-3 text-sm text-foreground hover:bg-muted"
            >
              {i.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
