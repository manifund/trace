'use client'

// The about page's source list. Starts in the server's order (tier, then id);
// clicking a header sorts by that column, clicking again reverses it.
import { useMemo, useState } from 'react'
import type { SourceInfo } from '@/db/grant'

type SortKey = 'name' | 'updated'

export function SourcesTable({ sources }: { sources: SourceInfo[] }) {
  const [sortKey, setSortKey] = useState<SortKey | null>(null)
  const [sortDesc, setSortDesc] = useState(true)

  const sorted = useMemo(() => {
    if (!sortKey) return sources
    const dir = sortDesc ? -1 : 1
    return [...sources].sort((a, b) => {
      if (sortKey === 'name') return dir * a.name.localeCompare(b.name)
      // Sources never ingested ("planned") go last either way.
      if (!a.last_ingested_at || !b.last_ingested_at) {
        return (a.last_ingested_at ? 0 : 1) - (b.last_ingested_at ? 0 : 1)
      }
      return dir * a.last_ingested_at.localeCompare(b.last_ingested_at)
    })
  }, [sources, sortKey, sortDesc])

  const toggle = (key: SortKey) => {
    if (key === sortKey) setSortDesc(!sortDesc)
    else {
      setSortKey(key)
      // Names read A–Z first; dates newest first.
      setSortDesc(key === 'updated')
    }
  }
  const arrow = (key: SortKey) => (key === sortKey ? (sortDesc ? ' ↓' : ' ↑') : '')
  const sortable = 'cursor-pointer select-none hover:text-ink'

  return (
    <table className="gb-table">
      <thead>
        <tr>
          <th className={sortable} onClick={() => toggle('name')}>
            Source{arrow('name')}
          </th>
          <th className={sortable} onClick={() => toggle('updated')}>
            Last updated{arrow('updated')}
          </th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((source) => (
          <tr key={source.id}>
            <td>{source.url ? <a href={source.url}>{source.name}</a> : source.name}</td>
            <td className="whitespace-nowrap">
              {source.last_ingested_at ? source.last_ingested_at.slice(0, 10) : 'planned'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
