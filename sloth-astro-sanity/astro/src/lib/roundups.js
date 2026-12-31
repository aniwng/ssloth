import {toHTML} from '@portabletext/to-html'
import {sanityClient, sanityConfigured} from './sanityClient.js'
import seedRoundups from './seed/roundups.json'

export const CATEGORIES = ['health', 'tech', 'home', 'accessories']

// Amazon Associates ID. Not sensitive — it's designed to appear in public
// URLs — so it's safe as a plain default here rather than requiring a CI
// secret, same pattern as astro.config.mjs's SITE_URL fallback.
const AMAZON_ASSOCIATE_TAG = import.meta.env.PUBLIC_AMAZON_ASSOCIATE_TAG || 'shoppingslo03-20'

const ROUNDUP_PROJECTION = `{
  _id,
  title,
  "slug": slug.current,
  category,
  publishedAt,
  updatedAt,
  archived,
  readingMinutes,
  intro,
  heroImage,
  ranked,
  showRankNumbers,
  buyingTips,
  pullQuote,
  products[]{
    rank, name, subtitle, blurb, examples, keySpecs, bestFor, skipIf, image, affiliateUrl,
    isEditorsPick, relatedLinks
  },
  stateDates[]{
    state, dates, rate, note
  },
  sources[]{
    title, url
  },
  faqs[]{
    question, answer
  }
}`

/**
 * Every roundup, newest first.
 *
 * With no Sanity project configured this falls back to the checked-in seed
 * content so the site still builds — a development convenience. Once
 * PUBLIC_SANITY_PROJECT_ID is set, Sanity is the source of truth, but if the
 * fetch itself fails (outage, permissions, network) this also falls back to
 * the seed rather than failing the build, so the site stays up on stale
 * content instead of going down entirely.
 */
export async function getRoundups() {
  if (!sanityConfigured) return sortRoundups(seedRoundups)

  try {
    const roundups = await sanityClient.fetch(
      `*[_type == "roundup" && defined(slug.current)] | order(publishedAt desc) ${ROUNDUP_PROJECTION}`,
    )
    return sortRoundups(roundups)
  } catch {
    return sortRoundups(seedRoundups)
  }
}

export async function getRoundup(slug) {
  const all = await getRoundups()
  return all.find((r) => r.slug === slug) ?? null
}

/** Roundups still being kept current. Everything that lists roundups uses this. */
export async function getActiveRoundups() {
  const all = await getRoundups()
  return all.filter((r) => r.archived !== true)
}

/** Archived roundups: still online at their URL, hidden from lists and the sitemap. */
export async function getArchivedRoundups() {
  const all = await getRoundups()
  return all.filter((r) => r.archived === true)
}

export async function getRoundupsByCategory(category) {
  const active = await getActiveRoundups()
  return active.filter((r) => r.category === category)
}

function sortRoundups(roundups) {
  return [...roundups].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
}

/**
 * Appends the Amazon Associates tag to a real Amazon product URL. Leaves
 * non-Amazon URLs and the "#" placeholder untouched — tagging only applies
 * once a product actually links to Amazon.
 */
export function withAffiliateTag(url) {
  if (!url || url === '#') return url
  try {
    const parsed = new URL(url)
    if (!/(^|\.)amazon\.[a-z.]+$/i.test(parsed.hostname)) return url
    parsed.searchParams.set('tag', AMAZON_ASSOCIATE_TAG)
    return parsed.toString()
  } catch {
    return url
  }
}

/** Portable Text -> HTML. Intros are plain paragraphs plus the occasional link. */
export function introToHtml(intro) {
  if (!intro) return ''
  return toHTML(intro, {
    components: {
      marks: {
        link: ({children, value}) =>
          `<a href="${escapeAttr(value?.href ?? '#')}" rel="nofollow noopener">${children}</a>`,
      },
    },
  })
}

/**
 * Portable Text -> plain text, truncated to a meta-description-friendly
 * length. Used for <meta name="description"> and og:description so every
 * article gets a unique description instead of all sharing BaseLayout's
 * generic default — duplicate descriptions across pages hurt SEO.
 */
export function introToPlainText(intro, maxLength = 155) {
  if (!intro) return ''
  const text = intro
    .flatMap((block) => block.children?.map((child) => child.text) ?? [])
    .join(' ')
    .trim()
  if (text.length <= maxLength) return text
  return text.slice(0, maxLength - 1).replace(/\s+\S*$/, '') + '…'
}

/** "updated jul 2026" — lowercase to match the prototype's voice. */
export function formatMonth(dateish) {
  if (!dateish) return ''
  const date = new Date(dateish)
  if (Number.isNaN(date.getTime())) return ''
  return date
    .toLocaleDateString('en-US', {month: 'short', year: 'numeric', timeZone: 'UTC'})
    .toLowerCase()
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}
