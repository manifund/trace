// Snapshots Manifund's "Big Nonprofits Post 2026" (Austin Chen and Caroline
// Ellison, manifund.substack.com) into data/reviews/manifund-big-nonprofits-2026.json,
// one review per org section. A body is the post's own words, lightly laid
// out: a "Top 5 picks" note when the org made Austin's or Caroline's shortlist
// (opened with a citation line, so it reads as the verdict), then the Review
// bullets as paragraphs, then Notable recent output and the
// Endorsements/disendorsements that other Trace reviews do not already carry.
// The org facts (founded, team size, funding) are left out: the funding comes
// from Trace itself. Usage: bun run scripts/fetch-manifund-big-nonprofits.ts
import { writeFileSync } from 'node:fs'
import * as cheerio from 'cheerio'
import type { CheerioAPI } from 'cheerio'
import type { AnyNode } from 'domhandler'
import { inlineMd, textOf } from './lib/html-md'

const URL_ = 'https://manifund.substack.com/p/big-nonprofits-post-2026'
const API = 'https://manifund.substack.com/api/v1/posts/big-nonprofits-post-2026'
const ID = 'manifund-big-nonprofits-2026'

// Section title -> name to file the review under.
const RENAME: Record<string, string> = {
  'CAIS (Center for AI Safety)': 'Center for AI Safety',
  'ARC (Alignment Research Center)': 'Alignment Research Center',
  'GovAI (Centre for the Governance of AI)': 'Centre for the Governance of AI',
  'IAPS (Institute for AI Policy and Strategy)': 'Institute for AI Policy and Strategy',
  'Sage (AI Digest, AI Village)': 'Sage',
  'ACS Research': 'Alignment of Complex Systems Research Group (ACS)',
  'Eleos AI Research': 'Eleos AI',
}

// Endorsement bullets another Trace review file already carries in full,
// matched by a prefix of the bullet: Zvi's 2025 post (zvi-2025) and Neel
// Nanda's and Ethan Perez's Manifund comments (manifund-NeelNanda,
// manifund-ethanjperez).
const COVERED = [
  'In 2025 Zvi said',
  'In 2025, Zvi wrote',
  'In 2025, Zvi said',
  'in 2025 Zvi wrote',
  'In 2025, Neel Nanda and Ethan Perez funded Transluce',
  'In 2025 Neel Nanda endorsed it',
]

// Who wrote each shortlist, for the citation line.
const PICKERS: Record<string, { name: string; pronoun: string }> = {
  'Austin:': { name: 'Austin', pronoun: 'his' },
  'Caroline:': { name: 'Caroline', pronoun: 'her' },
}

type Pick = { picker: string; label: string; note: string }

function liText($: CheerioAPI, li: AnyNode, base: string): string {
  return $(li)
    .children('p')
    .toArray()
    .map((p) =>
      $(p)
        .contents()
        .toArray()
        .map((k) => inlineMd($, k, base))
        .join('')
        .trim()
    )
    .join(' ')
    .trim()
}

function subItems($: CheerioAPI, li: AnyNode, base: string): string[] {
  return $(li)
    .children('ul')
    .children('li')
    .toArray()
    .map((k) => liText($, k, base))
}

// "Top 5 picks": h4 per picker, then a list whose items are org links (one
// or two per item) and an optional nested note. Caroline's first three share
// one note, given after the third; a note covers every link since the last note.
function shortlist($: CheerioAPI): Map<string, Pick[]> {
  const picks = new Map<string, Pick[]>()
  const h2 = $('h2')
    .toArray()
    .find((h) => textOf($(h)) === 'Top 5 picks')
  if (!h2) throw new Error('"Top 5 picks" not found')
  let cur = $(h2).next()
  let picker = ''
  while (cur.length > 0 && !cur.is('h2')) {
    if (cur.is('h4')) picker = textOf(cur)
    if (cur.is('ul')) {
      let pending: { anchor: string; label: string }[] = []
      for (const li of cur.children('li').toArray()) {
        const links = $(li)
          .children('p')
          .find('a[href^="#"]')
          .toArray()
          .map((a) => ({
            anchor: decodeURIComponent($(a).attr('href')!.slice(1)),
            label: textOf($(a)),
          }))
        pending.push(...links)
        const note = subItems($, li, URL_).join('\n\n')
        if (!note) continue
        for (const { anchor, label } of pending) {
          const list = picks.get(anchor) ?? []
          list.push({ picker, label, note })
          picks.set(anchor, list)
        }
        pending = []
      }
    }
    cur = cur.next()
  }
  return picks
}

const res = await fetch(API, { headers: { 'user-agent': 'Mozilla/5.0 (trace)' } })
if (!res.ok) throw new Error(`${API}: ${res.status}`)
const post = (await res.json()) as { body_html: string; post_date: string }
const $ = cheerio.load(post.body_html)
const picks = shortlist($)

const reviews = []
const usedPicks = new Set<string>()
for (const h4 of $('h4').toArray()) {
  const title = textOf($(h4))
  if (PICKERS[title]) continue
  const ul = $(h4).next('ul')
  if (ul.length === 0) throw new Error(`${title}: no fact list`)
  // Substack's heading anchors: "§" + lowercased title, runs of other characters as "-".
  const anchor =
    '§' +
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  const sections = new Map<string, string[]>()
  for (const li of ul.children('li').toArray()) {
    const label = textOf($(li).children('p').first()).replace(/:$/, '')
    if (label === 'Review' || label === 'Notable recent output' || label === 'Endorsements/disendorsements')
      sections.set(label, subItems($, li, URL_))
  }
  const review = sections.get('Review') ?? []
  if (review.length === 0) throw new Error(`${title}: no Review bullets`)
  const output = sections.get('Notable recent output') ?? []
  const endorsements = (sections.get('Endorsements/disendorsements') ?? []).filter(
    (e) => !COVERED.some((c) => e.startsWith(c))
  )
  const parts: string[] = []
  for (const pick of picks.get(anchor) ?? []) {
    const who = PICKERS[pick.picker]!
    parts.push(
      `${who.name} rated ${pick.label} as one of ${who.pronoun} top AI safety charities of 2026: ${pick.note}`
    )
    usedPicks.add(anchor)
  }
  parts.push(...review)
  if (output.length > 0)
    parts.push('**Notable recent output:**', output.map((o) => `- ${o}`).join('\n'))
  if (endorsements.length > 0)
    parts.push('**Endorsements/disendorsements:**', endorsements.map((e) => `- ${e}`).join('\n'))
  reviews.push({
    org: RENAME[title] ?? title,
    sourceUrl: `${URL_}#${anchor}`,
    review: parts.join('\n\n'),
  })
}
const unused = [...picks.keys()].filter((a) => !usedPicks.has(a))
if (unused.length > 0) throw new Error(`Shortlist anchors with no section: ${unused.join(', ')}`)
if (reviews.length < 30) throw new Error(`only ${reviews.length} reviews parsed`)

const file = {
  _comment:
    'Austin Chen and Caroline Ellison, "Big Nonprofits Post 2026" on the Manifund Substack, snapshotted by scripts/fetch-manifund-big-nonprofits.ts. Text is theirs, verbatim apart from layout: an org on Austin\'s or Caroline\'s Top 5 picks opens with that note behind a citation line, then the Review bullets, Notable recent output, and the Endorsements/disendorsements that other review files (zvi-2025, Manifund regrantor comments) do not already carry.',
  id: ID,
  reviewer: 'Austin Chen and Caroline Ellison',
  reviewerUrl: 'https://manifund.substack.com/',
  sourceUrl: URL_,
  reviewedAt: post.post_date.slice(0, 10),
  venue: 'Manifund',
  createOrgs: false,
  reviews,
}
const out = `data/reviews/${ID}.json`
writeFileSync(out, JSON.stringify(file, null, 2) + '\n')
console.log(`Wrote ${reviews.length} reviews to ${out}`)
