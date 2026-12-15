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
import { createAdminClient } from '@/db/supabase-admin'
import { classifyCauses } from './lib/causes'
import { runIngest, type SourceRecordInput } from './lib/ingest'
import { sha256 } from './lib/normalize'

const TRPC = 'https://bluedot.org/api/trpc'
const FUNDER = 'BlueDot Impact'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type RapidGrantee = {
  granteeName: string
  projectTitle?: string | null
  projectSummary?: string | null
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
type Programme = (typeof PROGRAMMES)[number]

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

// Career Transition records stored before the getPublicGrantees endpoint
// carry `granteeName` instead of `name`.
function granteeName(row: ProgrammeGrantee): string {
  return (row.name ?? (row as { granteeName?: string }).granteeName ?? '').trim()
}

async function rapidRecord(row: RapidGrantee): Promise<SourceRecordInput> {
  const amount = typeof row.amountUsd === 'number' ? row.amountUsd : null
  const date = monthToDate(row.monthLabel)
  return {
    // BlueDot exposes no grant id. Name, month and amount alone collide:
    // one grantee took two $1,000 grants in the same month, and 60-odd
    // rows were all named "Anonymous". The project text separates them and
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
      // Always BlueDot's own page: `link` is the grantee's project or
      // personal site, not a source for the grant.
      url: 'https://bluedot.org/grants/rapid',
      causeSlugs: classifyCauses({ text: `${row.granteeName} ${row.projectTitle ?? ''}` }),
    },
  }
}

async function programmeRecord(
  slug: Programme['slug'],
  row: ProgrammeGrantee
): Promise<SourceRecordInput> {
  const programme = PROGRAMMES.find((p) => p.slug === slug)!
  const name = granteeName(row)
  const plan = row.grantPlan?.trim() || null
  return {
    // Career Transition keys predate the getPublicGrantees endpoint and
    // keep the same name|plan hash so existing records carry over.
    key: `${slug}:${(await sha256([name, row.grantPlan ?? ''].join('|'))).slice(0, 24)}`,
    raw: row as never,
    parsed: {
      funderName: FUNDER,
      funderType: 'organization',
      recipientName: name,
      recipientType: row.imageKind === 'logo' ? 'organization' : 'individual',
      // BlueDot publishes no amount or date for these programmes.
      amount: null,
      currency: 'USD',
      date: null,
      datePrecision: null,
      description: plan || row.bio?.trim() || null,
      round: programme.round,
      url: `https://bluedot.org/grants/${slug}`,
      causeSlugs: classifyCauses({ text: `${plan ?? ''} ${row.bio ?? ''}` }),
    },
  }
}

// Every BlueDot record Trace has stored, tombstoned ones included, most
// recently seen first.
async function storedRecords(): Promise<{ key: string; raw: unknown }[]> {
  const db = createAdminClient()
  const out: { key: string; raw: unknown }[] = []
  for (let from = 0; ; from += 1000) {
    const { data } = await db
      .from('source_records')
      .select('source_record_key, raw')
      .eq('source_id', 'bluedot')
      .order('last_seen_at', { ascending: false })
      .order('source_record_key')
      .range(from, from + 999)
      .throwOnError()
    for (const row of data ?? []) out.push({ key: row.source_record_key, raw: row.raw })
    if ((data ?? []).length < 1000) return out
  }
}

// What makes two records the same grant. A rapid key hashes name, month,
// amount and title, so editing any one re-keys the grant (and an anonymous
// grantee who later gives their name changes it too); each id here survives
// some of those edits. Summaries are unique in the feed. Grantee and title
// alone are not (follow-on grants reuse the title), so the month goes with
// them. Programme grantees are one per name per programme.
function grantIds(slug: string, raw: unknown): string[] {
  if (slug === 'rapid') {
    const r = raw as RapidGrantee
    const name = r.granteeName.trim()
    const ids = [`grant|${name}|${r.monthLabel ?? ''}|${r.amountUsd ?? ''}`]
    if (r.projectSummary?.trim()) ids.push(`summary|${r.projectSummary.trim()}`)
    if (r.projectTitle?.trim())
      ids.push(`title|${name}|${r.projectTitle.trim()}|${r.monthLabel ?? ''}`)
    return ids
  }
  return [`${slug}|${granteeName(raw as ProgrammeGrantee)}`]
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
  for (const row of rapidRows) records.push(await rapidRecord(row))
  for (const p of programmes) {
    for (const row of p.rows) records.push(await programmeRecord(p.slug, row))
  }

  // Grantees BlueDot no longer lists (it dropped anonymous rapid grants from
  // the feed in December 2026, and grantees can withdraw) stay on Trace: every
  // record ever stored is fed back in, tombstoned ones included, so they are
  // kept and any already rejected come back. A stored record that is the same
  // grant (grantIds) as a listed one, or as a more recently seen stored one,
  // is an older edit of it and is left to tombstone, so no grant counts twice.
  const current = new Set(records.map((r) => r.key))
  const claimed = new Set([
    ...rapidRows.flatMap((r) => grantIds('rapid', r)),
    ...programmes.flatMap((p) => p.rows.flatMap((r) => grantIds(p.slug, r))),
  ])
  let kept = 0
  for (const prior of await storedRecords()) {
    if (current.has(prior.key)) continue
    const slug = prior.key.split(':')[0]
    if (slug !== 'rapid' && !PROGRAMMES.some((p) => p.slug === slug)) continue
    const ids = grantIds(slug, prior.raw)
    if (ids.some((id) => claimed.has(id))) continue
    for (const id of ids) claimed.add(id)
    const record =
      slug === 'rapid'
        ? await rapidRecord(prior.raw as RapidGrantee)
        : await programmeRecord(slug as Programme['slug'], prior.raw as ProgrammeGrantee)
    records.push({ ...record, key: prior.key })
    kept++
  }

  const listed = rapidRows.reduce((total, row) => total + (row.amountUsd ?? 0), 0)
  console.log(
    `BlueDot: ${rapidRows.length} rapid ($${Math.round(listed).toLocaleString()} listed of ` +
      `$${Math.round(stats.totalAmountUsd ?? 0).toLocaleString()} across ${stats.count ?? '?'} made), ` +
      programmes.map((p) => `${p.rows.length} ${p.slug}`).join(', ') +
      ` (no amounts published); ${kept} no longer listed, kept`
  )
  await runIngest('bluedot', records, { tombstone: true })
}

await main()
