import {readFileSync} from 'node:fs'
import {defineConfig} from 'astro/config'
import sitemap from '@astrojs/sitemap'
import {loadEnv} from 'vite'
import {createClient} from '@sanity/client'

// import.meta.env is not available in config files, so read the same .env the
// site uses (one level up) and let real env vars (CI) win.
const env = {...loadEnv(process.env.NODE_ENV ?? 'production', '..', ''), ...process.env}

/**
 * Slugs of archived roundups, so the sitemap can leave them out. With no
 * Sanity project configured this reads the seed content, like the site does.
 * On any error it warns and returns an empty list rather than failing the build.
 */
async function getArchivedSlugs() {
  try {
    if (!env.PUBLIC_SANITY_PROJECT_ID) {
      const seed = JSON.parse(readFileSync(new URL('./src/lib/seed/roundups.json', import.meta.url), 'utf8'))
      return seed.filter((r) => r.archived === true).map((r) => r.slug)
    }
    const client = createClient({
      projectId: env.PUBLIC_SANITY_PROJECT_ID,
      dataset: env.PUBLIC_SANITY_DATASET || 'production',
      apiVersion: '2024-01-01',
      useCdn: false,
      perspective: 'published',
      token: env.SANITY_READ_TOKEN || undefined,
    })
    return await client.fetch('*[_type=="roundup" && archived==true].slug.current')
  } catch (err) {
    console.warn(`[sitemap] could not load archived roundups, sitemap will include them: ${err?.message ?? err}`)
    return []
  }
}

const archivedPaths = new Set((await getArchivedSlugs()).filter(Boolean).map((slug) => `/${slug}/`))

export default defineConfig({
  // SITE_URL env var overrides this for staging/preview deploys.
  site: process.env.SITE_URL || 'https://shoppingsloth.com',
  integrations: [
    sitemap({
      // Keep noindex'd pages out of the sitemap — submitting a URL for
      // indexing and then telling the crawler not to index it is a
      // contradiction that shows up in Search Console as an error. These are
      // the archive pages past the first (src/pages/roundups/[...page].astro),
      // the /archive/ page, and every archived roundup.
      filter: (page) => {
        const {pathname} = new URL(page)
        if (/^\/roundups\/\d+\/?$/.test(pathname)) return false
        if (/^\/archive\/?$/.test(pathname)) return false
        return !archivedPaths.has(pathname.endsWith('/') ? pathname : `${pathname}/`)
      },
    }),
  ],
  vite: {
    // One .env for the whole scaffold, at sloth-astro-sanity/.env.
    // (The Sanity Studio is the exception — it needs its own, see sanity/.env.example.)
    envDir: '..',
  },
})
