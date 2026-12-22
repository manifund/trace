// Snapshots the AI Risk Mitigation Fund's Lightcone Commons grants from
// https://www.airiskfund.com/grants into data/curated/arm-fund.json.
//
// The ARM Fund gives through Lightcone Commons, so each of its grants is a
// share of a Lightcone Commons grant Trace already records (as Unknown Donors
// via Lightcone Commons). Each row names that grant in `partOf` (its key in
// lightcone-commons.json); ingest-curated.ts takes the share out of it, so
// the round total is unchanged. A grant only in Lightcone's private evaluator
// orders has no named row and comes out of the round's Unknown Recipients.
//
// The page lists grants from a Contentful entry list in __NEXT_DATA__. Rows
// flagged `ltff` are the fund managers' earlier Long-Term Future Fund grants,
// already in Trace from EA Funds; they are skipped. So is anything dated
// before the first Lightcone round.
//
// Re-run after the ARM Fund posts a new month, or after re-fetching
// Lightcone Commons (keys can move). Usage: bun run fetch-arm-fund
import { readFileSync, writeFileSync } from 'node:fs'

const PAGE = 'https://www.airiskfund.com/grants'
const OUT = 'data/curated/arm-fund.json'
const LIGHTCONE = 'data/curated/lightcone-commons.json'
const FUNDER = 'AI Risk Mitigation Fund'
const HEADERS = { 'user-agent': 'trace-grantbook (+https://trace.manifund.org)' }

// ARM listing name -> the Lightcone snapshot's listing name, where Lightcone
// has since renamed the listing (same recipient id on its ARMF funder page).
const LISTINGS: Record<string, string> = {
  'Pause IA: general funding application': 'Pause IA: Advocacy Officer',
}

// ARM listing name -> Trace recipient, for grants with no named Lightcone row
// (matched grants take the Lightcone row's recipient).
const RECIPIENTS: Record<string, string> = {
  'Resident Auditors for Frontier AI': 'Resident Auditors for Frontier AI',
}
const CAUSES: Record<string, string[]> = {
  'Foundation for American Innovation': ['ai-policy'],
  'Resident Auditors for Frontier AI': ['ai-policy'],
  'Vasisht Duddu': ['evals'],
}

type ArmGrant = {
  sys: { id: string }
  fields: {
    recipient: string
    organization?: string | null
    description?: string | null
    amountUSD?: number | null
    awardDate?: string | null
    ltff?: boolean
    unlisted?: boolean
  }
}
type LightconeRow = {
  recipient: string
  amount: number
  date: string
  program: string
  description: string
  key: string
  causes?: string[]
}

// Lightcone and ARM spell listings slightly differently ("ERA – AIxComms" vs
// "ERA - AIxComms").
const norm = (s: string) =>
  s
    .replace(/[‐-―−-]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

// The fetcher writes "<listing>. Public evaluators: ..." when it renamed the
// recipient, otherwise just "Public evaluators: ...".
function listingOf(row: LightconeRow): string {
  return row.description.match(/^(.*?)\. Public evaluators:/)?.[1] || row.recipient
}

const res = await fetch(PAGE, { headers: HEADERS })
if (!res.ok) throw new Error(`${PAGE}: HTTP ${res.status}`)
const nextData = (await res.text()).match(
  /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/
)?.[1]
if (!nextData) throw new Error('no __NEXT_DATA__ on the ARM Fund grants page')
const all = (JSON.parse(nextData) as { props: { pageProps: { grants: ArmGrant[] } } }).props
  .pageProps.grants

const lightcone = (JSON.parse(readFileSync(LIGHTCONE, 'utf8')) as { grants: LightconeRow[] }).grants
const firstRound = lightcone.map((r) => r.date).sort()[0]
const byListing = new Map<string, LightconeRow>()
const unknownByDate = new Map<string, LightconeRow>()
for (const row of lightcone) {
  if (row.recipient === 'Unknown Recipients') unknownByDate.set(row.date, row)
  else byListing.set(`${row.date}|${norm(listingOf(row))}`, row)
}

const grants: Record<string, unknown>[] = []
const unmatched: string[] = []
for (const { sys, fields } of all) {
  if (fields.ltff || fields.unlisted) continue
  const date = fields.awardDate?.slice(0, 10)
  if (!date || date < firstRound) continue
  const listing = fields.recipient.trim()
  const amount = fields.amountUSD ?? null
  const target = byListing.get(`${date}|${norm(LISTINGS[listing] ?? listing)}`)
  const unknown = unknownByDate.get(date)
  if (!target && !unknown) throw new Error(`${listing} (${date}): no Lightcone round on that date`)
  if (!target) unmatched.push(listing)
  if (target && amount && amount > target.amount) {
    throw new Error(
      `${listing}: ARM's $${amount} exceeds Lightcone's lower bound $${target.amount}`
    )
  }

  const recipient = target?.recipient ?? RECIPIENTS[listing] ?? listing
  const causes = target?.causes ?? CAUSES[listing]
  grants.push({
    recipient,
    funder: FUNDER,
    via: 'Lightcone Commons',
    amount,
    currency: 'USD',
    date,
    datePrecision: 'day',
    program: (target ?? unknown)!.program,
    description: [recipient === listing ? null : `${listing}.`, fields.description?.trim()]
      .filter(Boolean)
      .join(' '),
    sourceUrl: PAGE,
    key: `armf:${sys.id}`,
    partOf: (target ?? unknown)!.key,
    ...(causes ? { causes } : {}),
  })
}

if (grants.length < 40) throw new Error(`only ${grants.length} ARM Fund grants parsed`)
const total = grants.reduce((sum, g) => sum + ((g.amount as number) ?? 0), 0)
writeFileSync(
  OUT,
  `${JSON.stringify(
    {
      _comment:
        "AI Risk Mitigation Fund grants made through Lightcone Commons, written by scripts/fetch-arm-fund.ts from airiskfund.com/grants. Each row is the ARM Fund's share of the Lightcone Commons grant keyed in `partOf`; ingest-curated.ts subtracts it from that row. The page's earlier rows are the fund managers' LTFF grants and are not included.",
      grants,
    },
    null,
    2
  )}\n`
)
console.log(
  `ARM Fund: ${grants.length} grants, $${total.toLocaleString('en-US')}; ${unmatched.length} from Unknown Recipients: ${unmatched.join('; ')}`
)
