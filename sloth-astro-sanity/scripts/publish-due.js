#!/usr/bin/env node
/**
 * Promote every draft roundup whose publishedAt has arrived — the same
 * effect as running promote-draft.js for each due slug. Intended to run on
 * a schedule (see .github/workflows/publish-scheduled.yml) so September's
 * (and beyond) queued drafts go live on their planned dates without a human
 * clicking "Publish" in Studio.
 *
 * Completeness gate: a due draft that is missing a cover image, cited
 * sources, FAQs, or the per-product specs / "get it if" / "skip it if"
 * lines is also skipped. Ad networks judge thin affiliate pages as low
 * value, so nothing goes live unattended without them. See
 * missingContent() for the exact bar.
 *
 * Pre-publish step: each due draft's affiliate links get checked (see
 * lib/affiliateLinks.js) before it's promoted. A draft with a confirmed
 * dead link is skipped — left as a draft for a human to fix — rather than
 * letting a 404'd Amazon link go live unattended; every other due draft
 * still publishes normally.
 *
 * Pause switch: with PAUSE_PUBLISHING=true nothing is promoted and drafts stay
 * drafts. Edits to already-published roundups still trigger a deploy. Set it
 * in the workflow env (publish-scheduled.yml) and flip it to 'false' to resume.
 *
 *   PUBLIC_SANITY_PROJECT_ID=... SANITY_WRITE_TOKEN=... node publish-due.js
 *   node publish-due.js --dry-run   # print what would be published, write nothing
 */
import {createClient} from '@sanity/client'
import 'dotenv/config'
import {appendFileSync} from 'node:fs'
import {checkRoundup, formatReport, hasBroken} from './lib/affiliateLinks.js'

const dryRun = process.argv.includes('--dry-run')

async function main() {
  const projectId = process.env.PUBLIC_SANITY_PROJECT_ID
  const token = process.env.SANITY_WRITE_TOKEN
  if (!projectId) throw new Error('PUBLIC_SANITY_PROJECT_ID is not set')
  if (!token) throw new Error('SANITY_WRITE_TOKEN is not set — create an Editor token in sanity.io/manage')

  const client = createClient({
    projectId,
    dataset: process.env.PUBLIC_SANITY_DATASET || 'production',
    apiVersion: process.env.PUBLIC_SANITY_API_VERSION || '2024-01-01',
    token,
    useCdn: false,
  })

  if (process.env.PAUSE_PUBLISHING === 'true') {
    console.log('Publishing is paused (PAUSE_PUBLISHING=true); drafts left as drafts.')
    const edited = dryRun ? 0 : await recentlyEditedCount(client)
    setOutput('published', edited > 0 ? 'true' : 'false')
    return
  }

  const due = await client.fetch(
    `*[_type == "roundup" && _id in path("drafts.**") && publishedAt <= now()] | order(publishedAt asc)`,
  )

  if (due.length === 0) {
    console.log('Nothing due — no drafts with publishedAt in the past.')
    const edited = dryRun ? 0 : await recentlyEditedCount(client)
    setOutput('published', edited > 0 ? 'true' : 'false')
    return
  }

  const publishedSlugs = []
  const skippedSlugs = []

  for (const draft of due) {
    const slug = draft.slug?.current
    const publishedId = `roundup.${slug}`

    console.log(`\n${draft.title}`)
    console.log(`  ${draft._id} -> ${publishedId}  (was due ${draft.publishedAt})`)

    const missing = missingContent(draft)
    if (missing.length) {
      console.log(`  SKIPPED: incomplete, left as draft (${missing.join('; ')})`)
      skippedSlugs.push(slug)
      continue
    }

    const linkReport = await checkRoundup(draft)
    console.log(formatReport(linkReport))

    if (hasBroken(linkReport)) {
      console.log(`  SKIPPED — broken affiliate link(s), left as draft for review.`)
      skippedSlugs.push(slug)
      continue
    }

    if (dryRun) continue

    const {_id, _rev, ...rest} = draft
    await client.createOrReplace({...rest, _id: publishedId})
    await client.delete(draft._id)
    publishedSlugs.push(slug)
  }

  if (dryRun) {
    console.log('\nDry run complete — nothing written.')
    setOutput('published', 'false')
    return
  }

  console.log(`\nPublished ${publishedSlugs.length} roundup(s): ${publishedSlugs.join(', ') || 'none'}`)
  if (skippedSlugs.length) {
    console.log(`Skipped ${skippedSlugs.length} (broken links or incomplete): ${skippedSlugs.join(', ')}`)
  }
  // Edits to already-published roundups only reach the static site on a
  // deploy, so also deploy when any published roundup changed recently.
  const recentlyEdited = await recentlyEditedCount(client)
  setOutput('published', publishedSlugs.length > 0 || recentlyEdited > 0 ? 'true' : 'false')
  setOutput('slugs', publishedSlugs.join(', '))
  setOutput('skipped', skippedSlugs.join(', '))
}

async function recentlyEditedCount(client) {
  const n = await client.fetch(
    `count(*[_type == "roundup" && !(_id in path("drafts.**")) && dateTime(_updatedAt) > dateTime(now()) - 60*60*26])`,
  )
  if (n > 0) console.log(`${n} published roundup(s) edited in the last day; deploying.`)
  return n
}

/**
 * What a draft still lacks before it may publish unattended. Empty means ready.
 * Unranked guides (gift ideas, event guides) may have items without
 * affiliate links; the per-product fields are only required on linked items.
 */
function missingContent(doc) {
  const missing = []
  if (!doc.heroImage?.asset) missing.push('no cover image')
  if ((doc.sources?.length || 0) < 3) missing.push('fewer than 3 sources')
  if ((doc.faqs?.length || 0) < 3) missing.push('fewer than 3 FAQs')
  const linked = (doc.products || []).filter((p) => p.affiliateUrl)
  const thin = linked.filter((p) => !p.keySpecs || !p.bestFor || !p.skipIf)
  if (thin.length) missing.push(`${thin.length} product(s) missing keySpecs/bestFor/skipIf`)
  return missing
}

/** No-op outside GitHub Actions (GITHUB_OUTPUT unset). */
function setOutput(name, value) {
  if (!process.env.GITHUB_OUTPUT) return
  appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
}

main().catch((error) => {
  console.error(`\n${error.message}`)
  process.exit(1)
})
