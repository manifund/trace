import { Fragment } from 'react'
import { notFound } from 'next/navigation'
import { OrgBarChart } from '@/components/org-bar-chart'
import { OrgBreakdown } from '@/components/org-breakdown'
import { OrgGrantTable } from '@/components/org-grant-table'
import { OrgLogo } from '@/components/org-logo'
import { OrgReviews } from '@/components/org-reviews'
import { OrgReviewsWritten } from '@/components/org-reviews-written'
import { OrgStats } from '@/components/org-stats'
import { OrgTeamBlock } from '@/components/org-team'
import { getGrantsForOrg, type GrantRow } from '@/db/grant'
import { getOrgBySlug, listBusiestOrgSlugs } from '@/db/org'
import { getReviewsByOrg, getReviewsForOrg } from '@/db/review'
import { getRolesForPerson, getTeamForOrg } from '@/db/team'
import {
  byCause,
  byOrg,
  byYear,
  funderStats,
  recipientStats,
  stacksFor,
  viaStats,
  yearRange,
} from '@/utils/org-summary'
import { countsTowardCoverage, ESTIMATE_SYMBOLS, formatCoverage, formatMoney } from '@/utils/format'
import { LINK_KINDS, LINK_LABELS } from '@/utils/links'

export const revalidate = 600

// Prebuild the pages people actually click; the rest render on demand and
// are cached by the same ISR window.
export async function generateStaticParams() {
  const slugs = await listBusiestOrgSlugs()
  return slugs.map((slug) => ({ slug }))
}

function GrantList(props: {
  title: string
  grants: GrantRow[]
  side: 'made' | 'received' | 'via'
  // The section matching the org's main role repeats the stats at the top of
  // the page, so it leaves them off.
  showSummary?: boolean
}) {
  if (props.grants.length === 0) return null
  const priced = props.grants.filter((grant) => grant.amountUsd !== null)
  const total = priced.reduce((sum, grant) => sum + (grant.amountUsd ?? 0), 0)
  const avg = priced.length > 0 ? total / priced.length : null
  const coveredUsd =
    props.side === 'made'
      ? priced
          .filter((grant) => countsTowardCoverage(grant.recipientName))
          .reduce((sum, grant) => sum + (grant.amountUsd ?? 0), 0)
      : total
  const showCoverage = props.side === 'made' && coveredUsd < total
  const estimateNotes = Array.from(
    new Set(
      props.grants
        .filter((g) => g.amountEstimated && g.estimateNote)
        .map((g) => g.estimateNote as string)
    )
  )
  const noteId = `amount-notes-${props.title.toLowerCase().replace(/\W+/g, '-')}`
  return (
    <section className="mb-8">
      <h2 className="mb-2 font-display text-lg font-bold">
        {props.title}{' '}
        <span
          className={`text-sm font-normal text-ink-muted${props.showSummary === false ? ' hidden' : ''}`}
        >
          {props.grants.length.toLocaleString()} ·{' '}
          {props.grants.some((grant) => grant.amountEstimated) && (
            <a href={`#${noteId}`} title="Includes estimated amounts" className="text-brand">
              ~
            </a>
          )}
          {formatMoney(total)}
          {avg !== null && <> · {formatMoney(Math.round(avg))} average</>}
          {showCoverage && (
            <>
              {' '}
              ·{' '}
              <span title="Share of the total itemized as individual grants; aggregate and anonymous rows excluded">
                {formatCoverage(coveredUsd, total)} coverage
              </span>
            </>
          )}
        </span>
      </h2>
      <OrgGrantTable
        grants={props.grants}
        side={props.side}
        noteId={noteId}
        estimateNotes={estimateNotes}
      />
      {estimateNotes.length > 0 && (
        <div id={noteId} className="mt-1 text-xs text-ink-muted">
          {estimateNotes.map((note, i) => (
            <p key={note}>
              {ESTIMATE_SYMBOLS[i] ?? '*'} {note}
            </p>
          ))}
        </div>
      )}
    </section>
  )
}

export default async function Page(props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params
  const org = await getOrgBySlug(slug)
  if (!org) notFound()

  const [{ made, received, sponsored, via }, reviews, written, team, jobs] = await Promise.all([
    getGrantsForOrg(org.slug),
    getReviewsForOrg(org.id),
    getReviewsByOrg(org.id),
    getTeamForOrg(org.id),
    getRolesForPerson(org.id),
  ])
  // A person's own site sits where an org's homepage does; their other
  // profiles follow the type, muted.
  const website = org.website ?? org.links?.website ?? null
  const profiles = LINK_KINDS.flatMap((kind) => {
    const url = org.links?.[kind]
    return url && kind !== 'website' ? [{ kind, url }] : []
  })
  // Renames are worth a mention; plain aliases are matching plumbing.
  const formerNames = org.names.filter((name) => name.kind === 'former_name')

  // Only chart the via flow when this org is not also the funder of record.
  const viaOnly = via.filter((g) => g.funderSlug !== org.slug)
  const money = (grants: GrantRow[]) => grants.reduce((t, g) => t + (g.amountUsd ?? 0), 0)

  // Orgs wear several hats — a regrantor gives, receives and routes. Lead with
  // whichever role moves the most money, and keep the rest below.
  const roles = [
    { role: 'funder' as const, grants: made, total: money(made) },
    { role: 'recipient' as const, grants: received, total: money(received) },
    { role: 'via' as const, grants: viaOnly, total: money(viaOnly) },
  ]
  const primary = roles.sort((a, b) => b.total - a.total)[0]

  const stats =
    primary.role === 'funder'
      ? funderStats(made)
      : primary.role === 'via'
        ? viaStats(viaOnly)
        : recipientStats(received)

  const stackDimension = primary.role === 'recipient' ? 'funder' : 'cause'
  const chartGrants = primary.grants
  // Aggregate estimate rows ("Unknown Recipients", "Unknown Donors") are real
  // money but not real counterparties, so they would top a "biggest" list
  // without naming anyone. They stay in the chart, where the stacks have to add
  // up to the bar.
  const named = (rows: ReturnType<typeof byOrg>) =>
    rows.filter((row) => countsTowardCoverage(row.name))
  const breakdowns =
    primary.role === 'funder'
      ? [
          { title: 'Biggest cause areas', rows: byCause(made), total: money(made) },
          {
            title: 'Biggest recipients',
            rows: named(byOrg(made, 'recipient')),
            total: money(made),
          },
        ]
      : primary.role === 'via'
        ? [
            {
              title: 'Biggest funders',
              rows: named(byOrg(viaOnly, 'funder')),
              total: money(viaOnly),
            },
            {
              title: 'Biggest recipients',
              rows: named(byOrg(viaOnly, 'recipient')),
              total: money(viaOnly),
            },
          ]
        : [
            {
              title: 'Biggest funders',
              rows: named(byOrg(received, 'funder')),
              total: money(received),
            },
            // Plenty of charities regrant some of what they raise; show both
            // sides rather than only the money coming in.
            ...(money(made) > 0
              ? [
                  {
                    title: 'Biggest recipients',
                    rows: named(byOrg(made, 'recipient')),
                    total: money(made),
                  },
                ]
              : []),
          ]

  // Cause chips lead a recipient's page: what they work on, in their own data.
  const causeChips = primary.role === 'recipient' ? byCause(received).slice(0, 5) : []

  return (
    <div>
      <div className="flex items-center gap-3">
        <OrgLogo slug={org.slug} className="rounded-sm" />
        <h1 className="font-display text-xl leading-tight font-bold sm:text-2xl">{org.name}</h1>
      </div>
      {jobs.length > 0 && (
        <p className="text-sm">
          {jobs.map((role, i) => (
            <Fragment key={role.orgSlug}>
              {i > 0 && ' · '}
              {role.title && `${role.title}, `}
              <a href={`/orgs/${role.orgSlug}`}>{role.orgName}</a>
            </Fragment>
          ))}
        </p>
      )}
      <p className="mb-6 text-sm text-ink-muted">
        {website && (
          <>
            <a href={website}>{website.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>
            {' · '}
          </>
        )}
        {org.org_type}
        {profiles.map(({ kind, url }) => (
          <Fragment key={kind}>
            {' · '}
            <a href={url} className="text-inherit">
              {LINK_LABELS[kind]}
            </a>
          </Fragment>
        ))}
        {formerNames.length > 0 && (
          <>
            {' · '}
            {formerNames
              .map(
                (name) =>
                  `${name.name}${name.valid_to ? ` (until ${name.valid_to.slice(0, 4)})` : ''}`
              )
              .join(', ')}
          </>
        )}
      </p>
      {org.description && <p className="-mt-3 mb-6 max-w-prose text-sm">{org.description}</p>}
      <OrgTeamBlock team={team} />
      {causeChips.length > 0 && (
        <p className="mb-4 flex flex-wrap gap-1">
          {causeChips.map((chip) => (
            <span
              key={chip.name}
              className="rounded bg-paper-alt px-2 py-0.5 font-sans text-xs text-ink-muted"
            >
              {chip.name}
            </span>
          ))}
        </p>
      )}
      <OrgStats stats={stats} />
      <OrgBarChart
        years={yearRange(chartGrants)}
        totals={byYear(chartGrants)}
        stacks={stacksFor(chartGrants, stackDimension)}
      />
      <div className="flex flex-wrap gap-x-10">
        {breakdowns.map((breakdown) => (
          <OrgBreakdown
            key={breakdown.title}
            title={breakdown.title}
            rows={breakdown.rows}
            total={breakdown.total}
          />
        ))}
      </div>
      <OrgReviews reviews={reviews} />
      <OrgReviewsWritten name={org.name} reviews={written} />
      <GrantList
        title="Grants received"
        grants={received}
        side="received"
        showSummary={primary.role !== 'recipient'}
      />
      <GrantList
        title="Grants made"
        grants={made}
        side="made"
        showSummary={primary.role !== 'funder'}
      />
      <GrantList
        title="Grants via"
        grants={viaOnly}
        side="via"
        showSummary={primary.role !== 'via'}
      />
      <GrantList title="As fiscal sponsor" grants={sponsored} side="via" />
    </div>
  )
}
