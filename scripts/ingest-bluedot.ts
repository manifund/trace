// BlueDot Impact's own grant programmes, read from the tRPC endpoints that
// back bluedot.org/grants. Both procedures are named "...Public..." upstream —
// they return the grantees who agreed to be listed, and nothing else.
//
// Rapid Grants carry a name, amount and month. The other programmes (Career
// Transition, Seed and Media Grants) are listed by name and plan only;
// BlueDot publishes no amounts or dates for them, so those land as grants
// with an undisclosed amount, which records who was funded without inventing
// a figure. A grantee shown with a logo is an organisation, with a photo a person.
//
// Every call must succeed: tombstoning means an empty or failed programme
// would reject all of its grants, so a programme that errors or comes back
// near-empty stops the run instead.
import { classifyCauses } from './lib/causes'
import { runIngest, type SourceRecordInput } from './lib/ingest'
import { sha256 } from './lib/normalize'

const TRPC = 'https://bluedot.org/api/trpc'
const FUNDER = 'BlueDot Impact'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type RapidGrantee = {
  granteeName: string
  projectTitle?: string | null
  amountUsd?: number | null
  monthLabel?: string | null
  link?: string | null
}

type ProgrammeGrantee = {
  name: string
  bio?: string | null
  grantPlan?: string | null
  imageKind?: 'photo' | 'logo' | null
  profileUrl?: string | null
}

// slug -> round label, key prefix and the fewest grantees a healthy feed has.
const PROGRAMMES = [
  { slug: 'career-transition', round: 'Career Transition Grants', min: 20 },
  { slug: 'seed', round: 'Seed Grants', min: 3 },
  { slug: 'media', round: 'Media Grants', min: 3 },
] as const

// "Aug 2026" -> "2026-08-01", carried at month precision.
function monthToDate(label: string | null | undefined): string | null {
  if (!label) return null
  const [mon, year] = label.trim().split(/\s+/)
  const index = MONTHS.indexOf(mon.slice(0, 3))
  if (index < 0 || !/^\d{4}$/.test(year ?? '')) return null
  return `${year}-${String(index + 1).padStart(2, '0')}-01`
}

// tRPC batches two procedures per call and wants a superjson-shaped input for
// each, even though both take no arguments.
async function batch<T>(procedures: string[]): Promise<T[]> {
  const input = Object.fromEntries(
    procedures.map((_, i) => [i, { json: null, meta: { values: ['undefined'] } }])
  )
  const url = `${TRPC}/${procedures.join(',')}?batch=1&input=${encodeURIComponent(JSON.stringify(input))}`
  const res = await fetch(url, {
    headers: { 'user-agent': 'trace-grantbook (+https://trace.manifund.org)' },
  })
  if (!res.ok) throw new Error(`bluedot tRPC: HTTP ${res.status}`)
  const body = (await res.json()) as { result?: { data?: unknown }; error?: unknown }[]
  return body.map((entry, i) => {
    if (!entry?.result)
      throw new Error(
        `bluedot tRPC ${procedures[i]}: ${JSON.stringify(entry?.error).slice(0, 300)}`
      )
    return entry.result.data as T
  })
}

// grants.getPublicGrantees takes a plain { slug } input (no superjson).
async function programmeGrantees(slug: string): Promise<ProgrammeGrantee[]> {
  const input = encodeURIComponent(JSON.stringify({ 0: { slug } }))
  const res = await fetch(`${TRPC}/grants.getPublicGrantees?batch=1&input=${input}`, {
    headers: { 'user-agent': 'trace-grantbook (+https://trace.manifund.org)' },
  })
  if (!res.ok) throw new Error(`bluedot tRPC getPublicGrantees(${slug}): HTTP ${res.status}`)
  const [entry] = (await res.json()) as { result?: { data?: unknown }; error?: unknown }[]
  if (!Array.isArray(entry?.result?.data))
    throw new Error(
      `bluedot getPublicGrantees(${slug}): ${JSON.stringify(entry?.error).slice(0, 300)}`
    )
  return entry.result.data as ProgrammeGrantee[]
}

async function main() {
  const [rapid, rapidStats] = await batch<never>([
    'grants.getAllPublicRapidGrantees',
    'grants.getRapidGrantStats',
  ])
  const programmes = await Promise.all(
    PROGRAMMES.map(async (p) => {
      const rows = await programmeGrantees(p.slug)
      if (rows.length < p.min)
        throw new Error(`only ${rows.length} ${p.slug} grantees — feed changed?`)
      return { ...p, rows }
    })
  )

  const rapidRows = (rapid ?? []) as never as RapidGrantee[]
  const stats = (rapidStats ?? {}) as never as { count?: number; totalAmountUsd?: number }
  if (rapidRows.length < 100)
    throw new Error(`only ${rapidRows.length} rapid grantees — feed changed?`)

  const records: SourceRecordInput[] = []

  for (const row of rapidRows) {
    const amount = typeof row.amountUsd === 'number' ? row.amountUsd : null
    const date = monthToDate(row.monthLabel)
    records.push({
      // BlueDot exposes no grant id. Name, month and amount alone collide:
      // one grantee took two $1,000 grants in the same month, and 60-odd
      // rows are all named "Anonymous". The project text separates them and
      // keeps the key stable across runs.
      key: `rapid:${(
        await sha256(
          [row.granteeName, row.monthLabel ?? '', amount ?? '', row.projectTitle ?? ''].join('|')
        )
      ).slice(0, 24)}`,
      raw: row as never,
      parsed: {
        funderName: FUNDER,
        funderType: 'organization',
        recipientName: row.granteeName.trim(),
        recipientType: 'individual',
        amount,
        currency: 'USD',
        date,
        datePrecision: date ? 'month' : null,
        description: row.projectTitle?.trim() || null,
        round: 'Rapid Grants',
        url: row.link || 'https://bluedot.org/grants/rapid',
        causeSlugs: classifyCauses({ text: `${row.granteeName} ${row.projectTitle ?? ''}` }),
      },
    })
  }

  for (const p of programmes) {
    for (const row of p.rows) {
      const plan = row.grantPlan?.trim() || null
      records.push({
        // Career Transition keys predate the getPublicGrantees endpoint and
        // keep the same name|plan hash so existing records carry over.
        key: `${p.slug}:${(await sha256([row.name, row.grantPlan ?? ''].join('|'))).slice(0, 24)}`,
        raw: row as never,
        parsed: {
          funderName: FUNDER,
          funderType: 'organization',
          recipientName: row.name.trim(),
          recipientType: row.imageKind === 'logo' ? 'organization' : 'individual',
          // BlueDot publishes no amount or date for these programmes.
          amount: null,
          currency: 'USD',
          date: null,
          datePrecision: null,
          description: plan || row.bio?.trim() || null,
          round: p.round,
          url: `https://bluedot.org/grants/${p.slug}`,
          causeSlugs: classifyCauses({ text: `${plan ?? ''} ${row.bio ?? ''}` }),
        },
      })
    }
  }

  const listed = rapidRows.reduce((total, row) => total + (row.amountUsd ?? 0), 0)
  console.log(
    `BlueDot: ${rapidRows.length} rapid ($${Math.round(listed).toLocaleString()} listed of ` +
      `$${Math.round(stats.totalAmountUsd ?? 0).toLocaleString()} across ${stats.count ?? '?'} made), ` +
      programmes.map((p) => `${p.rows.length} ${p.slug}`).join(', ') +
      ' (no amounts published)'
  )
  await runIngest('bluedot', records, { tombstone: true })
}

await main()
