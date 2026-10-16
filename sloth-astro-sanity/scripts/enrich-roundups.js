#!/usr/bin/env node
/**
 * Backfills the supporting fields on already-published roundups.
 *
 * Why this exists
 * ---------------
 * The site tells readers, on every article, that it doesn't test products and
 * instead relies on published reviews and testing. Until now there was nothing
 * on the page backing that up: the generator researched sources for every
 * draft, validated them, and then dropped them before writing to Sanity (fixed
 * in lib/roundupSchema.js). Articles also had no FAQs and no per-product "get
 * it if / skip it if", so a pick's only downside was whatever the blurb chose
 * to admit.
 *
 * Every roundup published before those schema changes is missing all of it.
 * This script walks the published documents, asks Claude to research the
 * missing supporting detail for each, and patches it in.
 *
 * What it deliberately does NOT do
 * --------------------------------
 * Touch the picks, the ranks, the blurbs, the intro, or the title. Those have
 * been reviewed by a person and are live at a URL someone may have linked. The
 * enrichment is additive; if you want an article rewritten, rewrite it.
 *
 *   node enrich-roundups.js                  # dry run — prints, writes nothing
 *   node enrich-roundups.js --write          # patch drafts for human review
 *   node enrich-roundups.js --write --publish  # patch the live documents
 *   node enrich-roundups.js --slug best-e-readers-in-2026 --write
 *   node enrich-roundups.js --limit 5 --write
 *   node enrich-roundups.js --all --write    # re-run on articles already done
 *
 * No API key? Hand it the research instead of having it do the research:
 *
 *   node enrich-roundups.js --from out/enrichment.json
 *   node enrich-roundups.js --from out/enrichment.json --write
 *   node enrich-roundups.js --from out/enrichment.json --write --publish
 *
 * Add --drafts to work on the publishing queue (drafts not yet published)
 * instead of live articles; those drafts are patched in place:
 *
 *   node enrich-roundups.js --drafts --from out/enrichment.json --write
 *
 * See loadFromFile() below for the file shape. Only the slugs present in the
 * file are touched, so it works a batch at a time.
 */
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import 'dotenv/config'

import {enrichRoundup} from './lib/claude.js'
import {validateEnrichment} from './lib/roundupSchema.js'
import {getWriteClient, studioUrl} from './lib/sanityWrite.js'

const args = process.argv.slice(2)
const has = (flag) => args.includes(flag)
const valueOf = (flag) => {
  const i = args.indexOf(flag)
  return i === -1 ? null : args[i + 1]
}

const WRITE = has('--write')
const PUBLISH = has('--publish')
const REDO = has('--all')
const ONLY_SLUG = valueOf('--slug')
const LIMIT = Number(valueOf('--limit') || 0)
const FROM_FILE = valueOf('--from')
const DRAFTS = has('--drafts')

// _key is what lets the patch below touch only the new fields on each product.
// The projection is deliberately narrow; it must never be written back whole.
const FIELDS = `{
  _id, title, category, "slug": slug.current, sources, faqs,
  products[]{_key, rank, name, subtitle, blurb, bestFor, skipIf, keySpecs}
}`
// --drafts targets the publishing queue (drafts never yet published) instead of
// live articles, so new roundups can be enriched before they go out.
const QUERY = DRAFTS
  ? `*[_type == "roundup" && defined(slug.current) && _id in path("drafts.**")] | order(publishedAt asc) ${FIELDS}`
  : `*[_type == "roundup" && defined(slug.current)] | order(publishedAt asc) ${FIELDS}`

/** An article still needs a pass if any of the supporting fields is missing. */
function needsEnrichment(roundup) {
  if (!roundup.sources?.length) return true
  if (!roundup.faqs?.length) return true
  return (roundup.products ?? []).some((p) => !p.bestFor || !p.skipIf)
}

/**
 * Loads enrichment payloads from a JSON file instead of calling the Claude
 * API: `{"<slug>": {sources, faqs, products:[{rank, bestFor, skipIf, keySpecs}]}}`.
 *
 * Why this exists: the API path needs an ANTHROPIC_API_KEY, and the work it
 * does — research the published testing for a topic, then write the FAQs and
 * the per-pick "get it if / skip it if" — can equally be done by a person or
 * by an agent that is already reading the repo, and handed over as a file.
 * The payload goes through exactly the same validateEnrichment() checks and
 * the same patch logic either way, so nothing about the output is more
 * trusted for having come from a file.
 */
async function loadFromFile(path) {
  const raw = JSON.parse(await readFile(resolve(path), 'utf8'))
  const entries = new Map(Object.entries(raw))
  if (entries.size === 0) throw new Error(`${path} contains no entries`)
  return entries
}

async function main() {
  const client = getWriteClient()
  const fromFile = FROM_FILE ? await loadFromFile(FROM_FILE) : null
  // 'published' so we enrich what readers actually see, not a stale draft
  // sitting next to it.
  const all = await client.withConfig({perspective: DRAFTS ? 'raw' : 'published'}).fetch(QUERY)

  let queue = all.filter((r) => (REDO ? true : needsEnrichment(r)))
  if (ONLY_SLUG) queue = queue.filter((r) => r.slug === ONLY_SLUG)
  // A file covers a batch, not the whole site — anything it doesn't mention
  // is left for a later batch rather than failing the run.
  if (fromFile) queue = queue.filter((r) => fromFile.has(r.slug))
  if (LIMIT > 0) queue = queue.slice(0, LIMIT)

  if (queue.length === 0) {
    console.log(`Nothing to do — ${all.length} roundup(s) checked, all already enriched.`)
    return
  }

  console.log(`${queue.length} of ${all.length} roundup(s) need enrichment.`)
  if (!WRITE) console.log('Dry run — pass --write to actually patch. Nothing will be saved.\n')
  else console.log(PUBLISH ? 'Patching LIVE documents.\n' : 'Patching drafts for review.\n')

  const failures = []

  for (const [index, roundup] of queue.entries()) {
    console.log(`[${index + 1}/${queue.length}] ${roundup.slug}`)

    try {
      const {draft: payload, usage} = fromFile
        ? {draft: fromFile.get(roundup.slug), usage: null}
        : await enrichRoundup(roundup)
      if (!payload) throw new Error(`no entry for "${roundup.slug}" in ${FROM_FILE}`)
      validateEnrichment(payload, roundup)

      const byRank = new Map(payload.products.map((p) => [p.rank, p]))
      const set = {
        sources: payload.sources.map((source, i) => ({
          _type: 'source',
          _key: `source${i}`,
          title: source.title,
          url: source.url,
        })),
        faqs: payload.faqs.map((faq, i) => ({
          _type: 'faq',
          _key: `faq${i}`,
          question: faq.question,
          answer: faq.answer,
        })),
      }
      // Set only the new fields on each existing product, addressed by _key.
      // This used to rebuild the whole products array from the narrow query
      // projection above, which would have silently deleted every product's
      // affiliateUrl, isEditorsPick, image and examples. Path-level sets leave
      // everything else on the product exactly as it was, and since the paths
      // come from the existing documents, a payload can't rename or add picks.
      for (const product of roundup.products) {
        if (!product._key) throw new Error(`rank ${product.rank} has no _key; refusing to patch`)
        const extra = byRank.get(product.rank) ?? {}
        const at = `products[_key=="${product._key}"]`
        set[`${at}.bestFor`] = extra.bestFor
        set[`${at}.skipIf`] = extra.skipIf
        if (extra.keySpecs) set[`${at}.keySpecs`] = extra.keySpecs
      }

      console.log(`      ${set.sources.length} sources, ${set.faqs.length} FAQs`)
      for (const product of roundup.products) {
        const extra = byRank.get(product.rank) ?? {}
        console.log(`      ${product.rank}. ${product.name}`)
        console.log(`         get it if:  ${extra.bestFor}`)
        console.log(`         skip it if: ${extra.skipIf}`)
        if (extra.keySpecs) console.log(`         specs:      ${extra.keySpecs}`)
      }
      if (usage) console.log(`      tokens: ${usage.input_tokens} in / ${usage.output_tokens} out`)

      if (WRITE) {
        const now = new Date().toISOString()
        let targetId

        if (DRAFTS) {
          // A queued draft is patched in place. No updatedAt bump: it hasn't
          // been published yet, and an updatedAt earlier than its publishedAt
          // would render as "updated" before the article existed.
          targetId = roundup._id
          await client.patch(targetId).set(set).commit()
        } else if (PUBLISH) {
          // Bumping updatedAt is honest here: the page genuinely gained content.
          targetId = roundup._id
          await client.patch(targetId).set({...set, updatedAt: now}).commit()
        } else {
          // Draft for review: copy the published doc to a draft only if there
          // isn't one already (so in-progress edits survive), then patch it.
          // Note publish-due.js promotes any draft whose publishedAt has passed,
          // which for a live article is always — so this draft goes out on the
          // next daily run unless someone discards it first.
          targetId = `drafts.${roundup._id}`
          const published = await client.withConfig({perspective: 'published'}).getDocument(roundup._id)
          await client.createIfNotExists({...published, _id: targetId})
          await client.patch(targetId).set({...set, updatedAt: now}).commit()
        }
        console.log(`      saved → ${studioUrl({_id: targetId})}`)
      }
    } catch (error) {
      console.error(`      FAILED: ${error.message}`)
      failures.push({slug: roundup.slug, error: error.message})
    }

    console.log('')
  }

  if (failures.length) {
    console.error(`${failures.length} roundup(s) failed:`)
    for (const failure of failures) console.error(`  - ${failure.slug}: ${failure.error}`)
    process.exitCode = 1
  } else {
    console.log(`Done. ${queue.length} roundup(s) processed.`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
