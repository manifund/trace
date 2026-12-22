// Ingests curated snapshot datasets from data/curated/*.json — sources whose
// sites publish grants as pages/press releases rather than structured feeds
// (FLI, Schmidt Sciences, Foresight, Longview, ...). Each file is a research
// extraction with per-row provenance URLs; refresh by re-running the
// extraction and overwriting the file.
// Usage: bun run scripts/ingest-curated.ts [sourceId]
import { readFileSync } from 'node:fs'
import { classifyCauses } from './lib/causes'
import { runIngest, type SourceRecordInput } from './lib/ingest'
import { sha256 } from './lib/normalize'

type CuratedRow = {
  recipient: string
  funder?: string
  amount?: number | null
  currency?: string | null
  date?: string | number | null
  datePrecision?: 'day' | 'month' | 'year' | null
  amountEstimated?: boolean
  estimateNote?: string | null
  description?: string | null
  program?: string | null
  sourceUrl?: string | null
  // Intermediary vehicle(s): the money reached the recipient through these.
  via?: string | string[] | null
  // Legal entity that received the money on the recipient's behalf.
  fiscalSponsor?: string | null
  // Explicit cause slugs; bypasses programCauses and the keyword classifier.
  causes?: string[] | null
  // Explicit source-record key. Used by exported community suggestions so a
  // re-ingest updates the row the app already inserted instead of adding a
  // second copy; everything else derives its key from the row's contents.
  key?: string | null
  // In a shares file: the key of the row in the main file this grant is a
  // named funder's share of. The amount comes out of that row.
  partOf?: string | null
}

export type CuratedSource = {
  sourceId: string
  file: string
  defaultFunder: string
  funderType?: 'foundation' | 'fund' | 'organization' | 'individual' | 'government'
  // Cause slugs derived from the program name; null falls through to keywords.
  programCauses?: (program: string) => string[] | null
  // Files of named funders' shares of this file's grants (rows with partOf).
  // Each share is ingested as its own grant and subtracted from the row it
  // names; a row left with nothing is dropped. Totals are unchanged.
  shares?: string[]
}

const SOURCES: CuratedSource[] = [
  {
    sourceId: 'fli',
    file: 'fli.json',
    defaultFunder: 'Future of Life Institute',
    funderType: 'organization',
    programCauses: (program) => {
      if (/nuclear/i.test(program)) return ['x-risk-other']
      if (/ai safety|agi safety/i.test(program)) return ['technical-ai-safety']
      if (/governing ai|governance/i.test(program)) return ['ai-policy']
      if (/power concentration/i.test(program)) return ['gradual-disempowerment']
      if (/fellowship/i.test(program)) return ['training-pipelines']
      if (/religious|superintelligence imagined|multistakeholder/i.test(program)) {
        return ['ai-advocacy']
      }
      return null
    },
  },
  {
    sourceId: 'schmidt_sciences',
    file: 'schmidt-sciences.json',
    defaultFunder: 'Schmidt Sciences',
    funderType: 'foundation',
    programCauses: (program) => {
      if (/trustworthy ai|safety science/i.test(program)) return ['technical-ai-safety']
      // AI2050 is "beneficial AI" broadly; only keyword hits count as safety.
      return null
    },
  },
  {
    sourceId: 'foresight',
    file: 'foresight.json',
    defaultFunder: 'Foresight Institute',
    funderType: 'organization',
    programCauses: () => null,
  },
  {
    sourceId: 'longview',
    file: 'longview.json',
    defaultFunder: 'Longview Philanthropy',
    funderType: 'foundation',
    programCauses: (program) => {
      if (/nuclear/i.test(program)) return ['x-risk-other']
      if (/frontier ai/i.test(program)) return ['ai-safety']
      if (/digital minds|sentience/i.test(program)) return ['digital-minds']
      return null
    },
  },
  {
    sourceId: 'acx_grants',
    file: 'acx-grants.json',
    defaultFunder: 'ACX Grants',
    funderType: 'fund',
    programCauses: () => null,
  },
  {
    sourceId: 'org_reported',
    file: 'org-reported.json',
    defaultFunder: 'Undisclosed',
    funderType: 'organization',
    programCauses: () => null,
  },
  {
    sourceId: 'ftx_future_fund',
    file: 'ftx-future-fund.json',
    defaultFunder: 'FTX Future Fund',
    funderType: 'fund',
    programCauses: (program) => {
      if (/artificial intelligence/i.test(program)) return ['ai-safety']
      if (/biorisk/i.test(program)) return ['biosecurity']
      if (/effective altruism/i.test(program)) return ['ea-infrastructure']
      return null
    },
  },
  {
    sourceId: 'community',
    file: 'community.json',
    defaultFunder: 'Undisclosed',
    funderType: 'organization',
    programCauses: () => null,
  },
  {
    // Rows carry explicit causes (unknowns fall to the keyword classifier) and
    // keys from Lightcone's recipient ids, since amounts are lower bounds that
    // can move when another evaluator's order is made public.
    sourceId: 'lightcone_commons',
    file: 'lightcone-commons.json',
    // A funding platform, not the funder: rows name Lightcone Commons as via.
    defaultFunder: 'Unknown Donors',
    funderType: 'organization',
    // Funders that announce their Lightcone grants (fetch-arm-fund.ts).
    shares: ['arm-fund.json'],
  },
  {
    sourceId: 'macroscopic',
    file: 'macroscopic.json',
    defaultFunder: 'Macroscopic Ventures',
    funderType: 'foundation',
    programCauses: (program) => {
      if (/cooperative ai/i.test(program)) return ['ai-safety']
      if (/welfare & sentience/i.test(program)) return ['digital-minds']
      if (/s-risk/i.test(program)) return ['s-risk']
      if (/technical ai governance/i.test(program)) return ['technical-governance']
      if (/international/i.test(program)) return ['international-policy']
      if (/^ai governance$/i.test(program)) return ['ai-policy']
      if (/animal welfare/i.test(program)) return ['animal-welfare']
      if (/ai safety research/i.test(program)) return ['technical-ai-safety']
      return null
    },
  },
  {
    sourceId: 'fund_estimates',
    file: 'fund-estimates.json',
    defaultFunder: 'Undisclosed',
    funderType: 'fund',
    programCauses: (program) => {
      if (/coefficient giving/i.test(program)) return ['other']
      if (/ai safety/i.test(program)) return ['ai-safety']
      if (/animal welfare/i.test(program)) return ['animal-welfare']
      if (/biosecurity/i.test(program)) return ['biosecurity']
      if (/existential risk/i.test(program)) return ['x-risk-other']
      if (/other causes/i.test(program)) return ['other']
      return null
    },
  },
  {
    sourceId: 'jefftk',
    file: 'jefftk.json',
    defaultFunder: 'Julia Wise and Jeff Kaufman',
    funderType: 'individual',
    programCauses: () => null,
  },
  {
    sourceId: 'uk_aisi',
    file: 'uk-aisi.json',
    defaultFunder: 'UK AI Security Institute',
    funderType: 'government',
    programCauses: (program) => {
      if (/alignment project/i.test(program)) return ['technical-ai-safety']
      if (/systemic safety/i.test(program)) return ['ai-safety']
      if (/challenge fund/i.test(program)) return ['ai-safety']
      return null
    },
  },
  {
    sourceId: 'aria',
    file: 'aria.json',
    defaultFunder: 'Advanced Research + Invention Agency',
    funderType: 'government',
    programCauses: (program) => (/safeguarded ai/i.test(program) ? ['technical-ai-safety'] : null),
  },
  {
    sourceId: 'grantmaking_ai',
    file: 'grantmaking-ai.json',
    // Every row names its own funder; there is no house default.
    defaultFunder: 'Unknown Donors',
    funderType: 'organization',
  },
  {
    sourceId: 'openai_foundation',
    file: 'openai-foundation.json',
    defaultFunder: 'OpenAI Foundation',
    funderType: 'foundation',
  },
  {
    sourceId: 'navigation_fund',
    file: 'navigation-fund.json',
    defaultFunder: 'The Navigation Fund',
    funderType: 'foundation',
    programCauses: (program) => {
      if (/animal welfare/i.test(program)) return ['animal-welfare']
      return ['other']
    },
  },
]

function parseDate(row: CuratedRow): {
  date: string | null
  precision: 'day' | 'month' | 'year' | null
} {
  const raw = row.date === null || row.date === undefined ? '' : String(row.date).trim()
  if (!raw) return { date: null, precision: null }
  if (/^\d{4}$/.test(raw)) return { date: `${raw}-01-01`, precision: 'year' }
  if (/^\d{4}-\d{2}$/.test(raw)) return { date: `${raw}-01`, precision: 'month' }
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return { date: raw.slice(0, 10), precision: row.datePrecision ?? 'day' }
  }
  const year = raw.match(/(\d{4})/)?.[1]
  return year ? { date: `${year}-01-01`, precision: 'year' } : { date: null, precision: null }
}

// Splits named funders' shares out of the grants they belong to.
function withShares(rows: CuratedRow[], shares: CuratedRow[]): CuratedRow[] {
  if (shares.length === 0) return rows
  const remaining = new Map<string, number>()
  for (const row of rows) if (row.key) remaining.set(row.key, row.amount ?? 0)
  for (const share of shares) {
    const target = share.partOf ?? ''
    if (!remaining.has(target)) {
      throw new Error(`share ${share.key} (${share.recipient}): no row keyed "${target}"`)
    }
    remaining.set(target, remaining.get(target)! - (share.amount ?? 0))
  }
  const out: CuratedRow[] = []
  for (const row of rows) {
    const left = row.key ? remaining.get(row.key)! : (row.amount ?? 0)
    if (!row.key || left === row.amount) out.push(row)
    else if (left > 0.5) {
      out.push({
        ...row,
        amount: Math.round(left),
        estimateNote: [
          row.estimateNote,
          "Announced funders' shares are recorded as their own grants and subtracted here.",
        ]
          .filter(Boolean)
          .join(' '),
      })
    }
  }
  return [...out, ...shares]
}

// Builds source records from one curated file. Also used by ingest-990.ts,
// which folds the hand-read Form 990 files (fli-990.json, lightcone-990.json,
// laidir-990.json) into the irs_990 source.
export async function curatedRecords(source: CuratedSource): Promise<SourceRecordInput[]> {
  const read = (name: string) =>
    (JSON.parse(readFileSync(`data/curated/${name}`, 'utf8')) as { grants: CuratedRow[] }).grants
  const file = { grants: withShares(read(source.file), (source.shares ?? []).flatMap(read)) }
  const records: SourceRecordInput[] = []
  const keyCounts = new Map<string, number>()

  for (const row of file.grants) {
    const recipient = (row.recipient ?? '').trim()
    if (!recipient) continue
    const program = (row.program ?? '').trim()
    const { date, precision } = parseDate(row)
    const amount = typeof row.amount === 'number' && row.amount > 0 ? row.amount : null

    const baseKey = await sha256(
      [recipient, program, date ?? '', row.description ?? '', amount ?? ''].join('|')
    )
    const n = (keyCounts.get(baseKey) ?? 0) + 1
    keyCounts.set(baseKey, n)
    const explicitKey = row.key?.trim()

    const hinted = program ? source.programCauses?.(program) : null
    const text = `${recipient} ${row.description ?? ''} ${program}`
    records.push({
      key: explicitKey || (n === 1 ? baseKey : `${baseKey}#${n}`),
      raw: row as never,
      parsed: {
        funderName: row.funder?.trim() || source.defaultFunder,
        funderType: source.funderType ?? 'foundation',
        recipientName: recipient,
        amount,
        amountEstimated: row.amountEstimated ?? false,
        estimateNote: row.estimateNote ?? null,
        currency: row.currency ?? 'USD',
        date,
        datePrecision: precision,
        description: [row.description, program].filter(Boolean).join(' — ') || null,
        round: program || null,
        url: row.sourceUrl ?? null,
        sponsorName: row.fiscalSponsor ?? null,
        viaNames: row.via ? (Array.isArray(row.via) ? row.via : [row.via]) : undefined,
        causeSlugs: row.causes?.length
          ? row.causes
          : hinted
            ? classifyCauses({ labels: [], text }).includes('other')
              ? hinted
              : Array.from(new Set([...hinted, ...classifyCauses({ labels: [], text })])).filter(
                  (slug) => slug !== 'other'
                )
            : classifyCauses({ fund: source.sourceId, text }),
      },
    })
  }
  return records
}

// Only when run directly, not when ingest-990.ts imports curatedRecords.
if (process.argv[1]?.endsWith('ingest-curated.ts')) {
  const only = process.argv[2]
  for (const source of SOURCES) {
    if (only && source.sourceId !== only) continue
    await runIngest(source.sourceId, await curatedRecords(source))
  }
}
