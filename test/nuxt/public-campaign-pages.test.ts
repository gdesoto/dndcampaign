import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { NuxtPage } from '#components'
import { clearNuxtData, clearNuxtState } from '#imports'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
mockNuxtImport('useApi', () => () => ({ request }))

const stubs = { UTooltip: { template: '<div><slot /></div>' } }
const base = '/api/public/campaigns/shared'
const overview = {
  campaign: { name: 'Shattered Crown', system: 'D&D 5e', description: 'A kingdom in ruins.', dungeonMasterName: 'Mira' },
  sections: { showCharacters: false, showRecaps: true, showSessions: false, showGlossary: false, showQuests: true, showMilestones: false, showMaps: false, showJournal: false },
}
const quest = { id: 'q1', title: 'Find the crown', description: null, type: 'CAMPAIGN', track: 'MAIN', sourceType: 'FREE_TEXT', sourceText: 'Elder', reward: null, status: 'ACTIVE', progressNotes: null, expirationDate: null, createdAt: '2026-01-01T00:00:00Z' }
const responses: Record<string, unknown> = {
  [base]: overview,
  [`${base}/recaps`]: [{ id: 'r1', filename: 'r1.mp3', mimeType: 'audio/mpeg', durationSeconds: 60, createdAt: '2026-01-02T00:00:00Z', session: { id: 's1', title: 'The Fall', sessionNumber: 1, playedAt: '2026-01-01T00:00:00Z' } }],
  [`${base}/recaps/r1/playback/url`]: { url: '/r1.mp3' },
  [`${base}/quests`]: [quest, { ...quest, id: 'q2', title: 'Old errand', status: 'COMPLETED' }],
}
const sessionId = '11111111-1111-4111-8111-111111111111'
const journal = {
  items: [{ id: 'j1', title: 'Dragon sighting', authorName: 'Mira', contentMarkdown: 'Smoke over the hills.', updatedAt: '2026-01-03T00:00:00Z', tags: [{ id: 't1', displayLabel: 'Dragons' }], sessions: [{ sessionId, title: 'The Fall', sessionNumber: 1 }] }],
  pagination: { page: 2, pageSize: 20, total: 21, totalPages: 2 },
}
let wrapper: VueWrapper | undefined

beforeAll(async () => {
  // Compile the lazy route components before the per-test timeout starts.
  await Promise.all([
    import('../../app/pages/public/[publicSlug].vue'),
    import('../../app/pages/public/[publicSlug]/index.vue'),
    import('../../app/pages/public/[publicSlug]/quests.vue'),
    import('../../app/pages/public/[publicSlug]/journal.vue'),
    import('../../app/pages/public/[publicSlug]/recaps.vue'),
  ])
})

beforeEach(() => {
  clearNuxtData()
  clearNuxtState()
  overview.sections.showJournal = false
  request.mockReset().mockImplementation(async (url: string) => {
    if (url in responses) return responses[url]
    if (url.startsWith(`${base}/journal/entries?`)) return journal
    throw new Error(`Unexpected request: ${url}`)
  })
})
afterEach(() => { wrapper?.unmount(); wrapper = undefined })

async function open(path: string) {
  wrapper = await mountSuspended(defineComponent({ render: () => h(NuxtPage) }), { route: path, global: { stubs } })
  await flushPromises()
  return wrapper
}

describe('public campaign pages', () => {
  it('summarizes only the shared sections on the overview', async () => {
    const page = await open('/public/shared')
    await vi.waitFor(() => expect(page.text()).toContain('Find the crown'))

    expect(page.findAll('nav a').map(link => link.attributes('href'))).toEqual(['/public/shared', '/public/shared/recaps', '/public/shared/quests'])
    expect(page.text()).toContain('A kingdom in ruins.')
    expect(page.text()).toContain('The Fall')
    expect(page.find('a[href="/public/shared/recaps?recap=r1"]').exists()).toBe(true)
    expect(page.text()).not.toContain('Old errand')
    expect(page.text()).not.toContain('Read-only')
    expect([...new Set(request.mock.calls.map(([url]) => url))].sort()).toEqual([base, `${base}/quests`, `${base}/recaps`])
  })

  it('keeps section pages focused on their records and titles them for sharing', async () => {
    const page = await open('/public/shared/quests')
    await vi.waitFor(() => expect(page.text()).toContain('Old errand'))

    expect(page.get('h1').text()).toContain('Quests')
    expect(page.text()).toContain('Shattered Crown')
    expect(page.text()).not.toContain('A kingdom in ruins.')
    await vi.waitFor(() => expect(document.title).toBe('Quests | Shattered Crown | DM Vault'))
  })

  it('plays recaps on the Recaps tab and copies any item link without playing it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const page = await open('/public/shared/recaps')
    await vi.waitFor(() => expect(page.find('ol[aria-label="Session recap playlist"]').exists()).toBe(true))

    const item = page.get('ol[aria-label="Session recap playlist"] li')
    expect(item.text()).toContain('Session 1')
    expect(item.text()).toContain('The Fall')
    await item.get('button[aria-label="Copy link to The Fall audio recap"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/public/shared/recaps?recap=r1`)
    expect(document.title).toBe('Recaps | Shattered Crown | DM Vault')
  })

  it('explains a section the owner stopped sharing instead of requesting it', async () => {
    const page = await open('/public/shared/journal')
    await vi.waitFor(() => expect(page.text()).toContain("This section isn't shared"))

    expect(page.find('a[href="/public/shared"]').exists()).toBe(true)
    expect(page.text()).not.toContain('Try again')
    expect(request.mock.calls.some(([url]) => String(url).includes('/journal'))).toBe(false)
  })

  it('keeps journal filters and page in the URL and filters from entry badges', async () => {
    overview.sections.showJournal = true
    const page = await open('/public/shared/journal?tag=Dragons&page=2')
    await vi.waitFor(() => expect(page.text()).toContain('Dragon sighting'))

    const journalCalls = request.mock.calls.map(([url]) => String(url)).filter(url => url.includes('/journal/entries'))
    expect(new Set(journalCalls)).toEqual(new Set([`${base}/journal/entries?tag=Dragons&page=2&pageSize=20`]))
    expect(page.text()).toContain('Tag: Dragons')
    // Choosing another filter returns to the first page.
    expect(page.find(`a[href="/public/shared/journal?tag=Dragons&session=${sessionId}"]`).exists()).toBe(true)
    // Pagination keeps the active filter.
    expect(page.find('a[href="/public/shared/journal?tag=Dragons"]').exists()).toBe(true)
  })
})
