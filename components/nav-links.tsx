'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

const LINKS = [
  ['/', 'Overview'],
  ['/grants', 'Grants'],
  ['/funders', 'Funders'],
  ['/recipients', 'Recipients'],
  ['/charts', 'Charts'],
  ['/edit', 'Edit'],
  ['/about', 'About'],
] as const

export function NavLinks() {
  const pathname = usePathname()
  return (
    <nav className="no-scrollbar order-3 -mx-3 -mb-px flex w-[calc(100%+1.5rem)] gap-5 overflow-x-auto px-3 max-sm:mask-r-from-85% sm:mx-0 sm:w-full sm:px-0 lg:order-2 lg:w-auto lg:overflow-visible">
      {LINKS.map(([href, label]) => {
        const active = href === '/' ? pathname === '/' : pathname.startsWith(href)
        return (
          <Link
            key={href}
            href={href}
            className={cn(
              'caps-label shrink-0 border-b-2 pt-1 pb-2 hover:no-underline! lg:pt-0',
              active ? 'border-brand text-brand!' : 'border-transparent hover:text-ink!'
            )}
          >
            {label}
          </Link>
        )
      })}
    </nav>
  )
}
