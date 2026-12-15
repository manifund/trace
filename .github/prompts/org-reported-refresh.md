# Monthly recipient-disclosure refresh

You are refreshing Trace (trace.manifund.org), a database of AI safety
grants. Your one job: check every source page behind
`data/curated/org-reported.json` (funding that recipient orgs disclose about
themselves) for donations not yet recorded, and append them. You have NO
database access (deliberately); a human reviews your changes as a pull
request, and ingestion happens after merge.

The workflow checks your coverage afterwards: any URL from the list below
that is missing from your checklist is reported in the pull request as
skipped. Check them all.

Work in the foreground, yourself, until every item is done. Do not spawn
subagents or background tasks: this run ends the moment you stop
responding, and anything still running in the background is killed and
lost.

## The pages

`.refresh/org-reported-urls.txt` lists every distinct `sourceUrl` in the file,
one per line. Fetch every one of them. Do not sample, batch-skip, or decide a
page is not worth checking.

- **Living pages** (funders, transparency or about pages, donor lists,
  top-contributor lists): look for donors or donations not already in the
  file for that recipient.
- **Fixed documents** (a dated blog post, a single year's annual report or
  Form 990, a news article): these won't change. Look for a newer edition
  from the same org — next year's annual report, a later 990 on ProPublica,
  a follow-up funding post — and extract from that if it exists.
- If a page fails to load, try once more (or an alternate such as the
  web.archive.org copy) and then record it as failed. Never record a failed
  page as "nothing new".

## Ground rules

- Only edit `data/curated/org-reported.json`. Nothing else.
- Read the existing rows for the same recipient first and match their
  schema and conventions (funder naming, tier estimates at the geometric
  mean or tier minimum for open-ended tiers, `estimateNote` wording,
  description wording, `sourceUrl`).
- STRICT RULE: only add a row if the (funder, recipient) pair has no grant
  in the database — check with the public API, e.g.
  `https://trace.manifund.org/api/v0/grants?funder=<slug>&recipient=<slug>`
  (see /api/v0 for usage). Money that came via an intermediary counts as
  covered if the via matches.
- Never invent amounts. If a source states no amount, leave `amount` null.
- Do not modify existing rows unless the source itself corrected them; note
  any such change in the summary.
- Validate the file parses: `python3 -m json.tool data/curated/org-reported.json`.

## Output

1. `.refresh/org-reported-checked.txt`: one line per URL from the list, as
   `<url><TAB><outcome>`, where outcome is one of `new rows: N`,
   `nothing new`, `newer edition: <url>, new rows: N`, or `failed: <reason>`.
   Write each line as soon as you finish that page, so the file is complete
   even if you run out of time.
2. `.refresh/org-reported-summary.md`: a `## Recipient disclosures` section with
   a table of the new rows (recipient, funder, amount, date, source URL) and
   any pairs you skipped because the database already had them.
