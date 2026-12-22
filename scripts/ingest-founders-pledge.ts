// Founders Pledge Global Catastrophic Risks Fund grants, from the fund page
// https://www.founderspledge.com/funds/global-catastrophic-risks-fund. The
// page's "Load More" tables are rendered from its React Server Components
// payload, which carries every row: { id, date, name, recipientUrl, grant,
// amount, grantUrl }. The row id is the record key.
//
// Two tables:
// - "Direct and co-funded grants": the Fund's own money. A starred name
//   ("Future Matters*") was not paid in USD; the amount is FP's converted
//   USD reference value.
// - "Advised grants": "identified, evaluated and advised on by Fund Managers;
//   resources were deployed by external philanthropists ... separately from
//   the Fund". Funder Unknown Donors, via the Fund (as Sentinel Bio's starred
//   grants).
// Listing names are often "Org: Project"; the org is the recipient and FP's
// name stays in the description.
import { runIngest, type SourceRecordInput } from './lib/ingest'

const PAGE = 'https://www.founderspledge.com/funds/global-catastrophic-risks-fund'
const FUNDER = 'Founders Pledge Global Catastrophic Risks Fund'
const HEADERS = { 'user-agent': 'trace-grantbook (+https://trace.manifund.org)' }

type Row = {
  id: number
  date: string
  name: string
  recipientUrl: string | null
  grant: string | null
  amount: string | null
  grantUrl: string | null
}
type Table = { id: number; title: string; text: string | null; recipients: Row[] }

// FP listing name (after stripping "*", ": Project" / " - Project" and a
// trailing "(ABBR)") -> Trace recipient name, where it differs from the org
// Trace already has.
const RECIPIENTS: Record<string, string> = {
  'College of William & Mary': 'William & Mary',
  'James Martin Center for Nonproliferation Studies (Middlebury)':
    'James Martin Center for Nonproliferation Studies',
  'Center for Nonproliferation Studies': 'James Martin Center for Nonproliferation Studies',
  'International Association for Safe and Ethical Artificial Intelligence':
    'International Association for Safe and Ethical AI (IASEAI)',
  'PIBBSS (Principles of Intelligence)': 'Principles of Intelligence',
  'International Biosecurity and Biosafety Initiative for Science': 'IBBIS',
  'Brookings-Hoover': 'Brookings Institution',
  'The U.S. National Academy of Sciences Committee on International Security and Arms Control':
    'National Academy of Sciences',
  'FAR.AI': 'FAR AI',
}

// Hand causes by FP row id, for grants the rules below would tag too broadly.
const CAUSES: Record<number, string[]> = {
  9133: ['international-policy', 'x-risk-other'], // CSR ELDEX: US-China dialogue leaders, all risks
  9135: ['ai-policy'], // IASEAI AI Crisis Response
  9137: ['training-pipelines'], // PIBBSS Discernment Development Project
  9140: ['gradual-disempowerment'], // AOI Gradual Disempowerment Observatory
  9142: ['ai-policy', 'evals'], // Apart Research: EU AI Office enforcement
  9143: ['ai-policy', 'evals'], // FAR.AI: EU AI Office evaluations
  9144: ['ai-advocacy', 'biosecurity'], // CLTR: UK AI safety and biosecurity comms
  9145: ['evals'], // EvalEval Coalition: Every Eval Ever dashboard
  9149: ['x-risk-other'], // Carnegie Global Guardrails: GCR crisis management
  9152: ['ai-advocacy'], // Tarbell: AI journalism
  9153: ['international-policy', 'ai-bio'], // CNAS Northeast Asia Track II
  9157: ['x-risk-other'], // CNS war termination
  9158: ['international-policy', 'x-risk-other'], // ACONA arms control curriculum
  9161: ['international-policy', 'ai-bio'], // INHR US-China AI dialogues
  9171: ['international-policy', 'ai-bio'], // INHR US-China AI dialogues
}

function causes(row: Row): string[] {
  if (CAUSES[row.id]) return CAUSES[row.id]
  const text = `${row.name} ${row.grant ?? ''}`
  const ai = /\bAI\b|\bAGI\b|artificial|superintelligence|frontier/i.test(text)
  const bio = /bio|pandemic|\bPPE\b|mirror/i.test(text)
  const nuclear =
    /nuclear|arms control|space|deterren|war termination|interceptor|escalat|strategic/i.test(text)
  if (ai && bio) return ['ai-bio']
  if (bio) return ['biosecurity']
  if (ai) {
    const intl =
      /china|dialogue|international|diplomat|asean|nato|track|global|europe|summit|rival/i.test(
        text
      )
    return [intl ? 'international-policy' : 'ai-policy', ...(nuclear ? ['x-risk-other'] : [])]
  }
  return ['x-risk-other']
}

function recipientName(listing: string): string {
  const name = listing.replace(/\*\s*$/, '').trim()
  if (RECIPIENTS[name]) return RECIPIENTS[name]
  const org = name
    .split(/:\s| [–-] /)[0]
    .replace(/\s+\([A-Z][A-Za-z.]*\)$/, '')
    .trim()
  return RECIPIENTS[org] ?? org
}

// The RSC payload is a run of self.__next_f.push([1,"<js string>"]) chunks;
// joined, it holds each table as a JSON object starting {"id":N,"title":...}.
function tables(html: string): Table[] {
  const payload = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)]
    .map((m) => JSON.parse(m[1]) as string)
    .join('')
  const out: Table[] = []
  for (const m of payload.matchAll(/\{"id":\d+,"title":"[^"]*","text":/g)) {
    const start = m.index!
    // Find the matching close brace, skipping strings.
    let depth = 0
    let inString = false
    for (let i = start; i < payload.length; i++) {
      const c = payload[i]
      if (inString) {
        if (c === '\\') i++
        else if (c === '"') inString = false
      } else if (c === '"') inString = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        const table = JSON.parse(payload.slice(start, i + 1)) as Table
        if (Array.isArray(table.recipients)) out.push(table)
        break
      }
    }
  }
  return out
}

function record(row: Row, advised: boolean, part?: { amount: number; keySuffix: string }) {
  const listing = row.name.trim()
  const recipient = recipientName(listing)
  const converted = listing.endsWith('*')
  const amount = part?.amount ?? (Number(row.amount) || null)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : null
  const description = [
    listing.replace(/\*\s*$/, '') !== recipient ? `${listing.replace(/\*\s*$/, '')}.` : null,
    row.grant?.trim().replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
    advised
      ? 'Advised by the Founders Pledge GCR Fund managers and paid by external philanthropists, separately from the Fund.'
      : null,
  ]
    .filter(Boolean)
    .join(' ')
  return {
    key: `${row.id}${part?.keySuffix ?? ''}`,
    raw: { ...row, table: advised ? 'Advised grants' : 'Direct and co-funded grants' } as never,
    parsed: {
      funderName: advised ? 'Unknown Donors' : FUNDER,
      funderType: 'fund',
      viaNames: advised ? [FUNDER] : undefined,
      recipientName: recipient,
      amount,
      amountEstimated: converted,
      estimateNote: converted
        ? 'Not paid in USD; Founders Pledge lists a converted USD reference value.'
        : null,
      currency: 'USD',
      date,
      datePrecision: date ? 'day' : null,
      description: description || null,
      round: advised ? 'Advised grants' : null,
      url: row.grantUrl?.startsWith('http') ? row.grantUrl : PAGE,
      causeSlugs: causes(row),
    },
  } satisfies SourceRecordInput
}

async function main() {
  const res = await fetch(PAGE, { headers: HEADERS })
  if (!res.ok) throw new Error(`Founders Pledge GCR Fund page: HTTP ${res.status}`)
  const found = tables(await res.text())
  const direct = found.find((t) => /direct/i.test(t.title))
  const advised = found.find((t) => /advised/i.test(t.title))
  if (!direct || !advised) {
    throw new Error(`grant tables not found (got: ${found.map((t) => t.title).join(', ')})`)
  }

  const records: SourceRecordInput[] = []
  for (const row of direct.recipients) {
    // "A co-funded grant with $200k from GCRF and $350k from advised grants":
    // the Fund's share is its grant, the rest an advised grant.
    const split = row.grant?.match(
      /co-funded grant with \$(\d+)k from GCRF and \$(\d+)k from advised grants/i
    )
    if (split) {
      records.push(record(row, false, { amount: Number(split[1]) * 1000, keySuffix: '' }))
      records.push(record(row, true, { amount: Number(split[2]) * 1000, keySuffix: ':advised' }))
    } else records.push(record(row, false))
  }
  for (const row of advised.recipients) records.push(record(row, true))

  if (records.length < 50)
    throw new Error(`only ${records.length} Founders Pledge GCR grants parsed — page changed?`)
  const total = records.reduce((sum, r) => sum + (r.parsed.amount ?? 0), 0)
  console.log(
    `Founders Pledge GCR Fund: ${direct.recipients.length} direct, ${advised.recipients.length} advised, ${records.length} records, $${total.toLocaleString()}`
  )
  if (process.argv.includes('--dry')) {
    for (const r of records)
      console.log(
        r.key,
        r.parsed.date,
        r.parsed.amount,
        r.parsed.funderName === FUNDER ? '' : '[advised]',
        r.parsed.recipientName,
        '|',
        r.parsed.causeSlugs?.join(',')
      )
    return
  }
  await runIngest('founders_pledge_gcr', records, { tombstone: true })
}

await main()
