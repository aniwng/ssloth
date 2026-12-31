// The free calculators under /tools/. One list, used by the tools index, the
// homepage block and the callout on related roundups. Add a tool here and
// give it a page at src/pages/tools/<slug>.astro.
export const TOOLS = [
  {
    slug: 'appliance-running-cost',
    title: 'Appliance running cost calculator',
    blurb: 'What a heater, dehumidifier or humidifier costs to run, from its watts and your electricity rate.',
    callout: 'Working out what it costs to run?',
    calloutLink: 'Try our running-cost calculator.',
    related: [
      'space-heaters-worth-plugging-in-this-fall',
      'dehumidifiers-worth-trusting-with-a-musty-basement',
      'top-5-humidifiers-for-dry-indoor-air',
    ],
  },
  {
    slug: 'air-purifier-room-size',
    title: 'Air purifier room size calculator',
    blurb: 'The CADR a room needs, by the AHAM two-thirds rule, and the air changes a purifier gives you.',
    callout: 'Not sure what size purifier your room needs?',
    calloutLink: 'Try our room size calculator.',
    related: ['best-air-purifiers-for-allergy-season'],
  },
  {
    slug: 'power-station-runtime',
    title: 'Power station runtime calculator',
    blurb: 'How long a portable power station runs a device, and how many Wh you need for a target time.',
    callout: 'Wondering how long it will run your gear?',
    calloutLink: 'Try our runtime calculator.',
    related: ['best-portable-power-stations-for-power-outages'],
  },
]

export const toolPath = (tool) => `/tools/${tool.slug}/`

export const getTool = (slug) => TOOLS.find((t) => t.slug === slug) ?? null

/** The tool a roundup should point to, if any. */
export const toolForRoundup = (roundupSlug) => TOOLS.find((t) => t.related.includes(roundupSlug)) ?? null

/** Fallback link text for a related roundup whose title is not available. */
export const slugToText = (slug) => slug.replace(/-/g, ' ')
