import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, reactive, ref, shallowRef } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { useRecapWatch, type ResolveRecapPlayback, type WatchRecap } from '../../app/composables/useRecapWatch'
import type { MediaSource, MediaQueue } from '../../app/composables/useMediaPlayer'
import RecapLinks from '../../app/components/campaign/RecapLinks.vue'

const harness = vi.hoisted(() => ({ player: null as unknown, route: null as { query: Record<string, string | undefined> } | null, push: vi.fn(), replace: vi.fn() }))
mockNuxtImport('useMediaPlayer', () => () => harness.player)
// Mocks also run during Nuxt startup in test-utils v4; retain the real router lifecycle.
mockNuxtImport('useRoute', original => () => ({ ...original(), ...harness.route }))
mockNuxtImport('useRouter', original => () => ({ ...original(), push: harness.push, replace: harness.replace }))

describe('recap watch playlist', () => {
  const recaps = [3, 2, 1].map(number => ({
    id: `r${number}`, filename: `recap-${number}`, mimeType: number === 2 ? 'video/mp4' : 'audio/mpeg',
    createdAt: '2026-09-06', session: { id: `s${number}`, title: `Session ${number}`, sessionNumber: number },
  }))
  const state = ref<{ source: MediaSource | null; presentation: string; error: string; autoplay: boolean; playToken: number }>({ source: null, presentation: 'page', error: '', autoplay: false, playToken: 0 })
  const element = shallowRef<HTMLMediaElement | null>(null)
  const queue = ref<MediaQueue | null>(null)
  const loadSource = vi.fn((source: MediaSource) => { state.value.source = source })
  const playSource = vi.fn(async (source: MediaSource) => { state.value.source = source })
  const resolvePlayback = vi.fn<ResolveRecapPlayback>(async (id: string) => ({ url: `https://example.test/${id}.mp4` }))
  const stop = vi.fn(() => { state.value.source = null })
  const mount = async (id = 'r1', items = ref<WatchRecap[]>(recaps)) => {
    harness.route = reactive({ query: { recap: id } })
    let controls!: ReturnType<typeof useRecapWatch>
    const wrapper = await mountSuspended(defineComponent({
      setup() {
        controls = useRecapWatch({ recaps: items, resolvePlayback, queueKey: '/campaigns/c1' })
        return () => null
      },
    }))
    await flushPromises()
    return { wrapper, controls }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    harness.replace.mockReset()
    localStorage.clear()
    state.value = { source: null, presentation: 'page', error: '', autoplay: false, playToken: 0 }
    element.value = document.createElement('audio')
    queue.value = null
    harness.player = { state, element, queue, loadSource, playSource, stop }
    playSource.mockImplementation(async source => { state.value.source = source })
    resolvePlayback.mockImplementation(async id => ({ url: `https://example.test/${id}.mp4` }))
  })

  it('honors a shared recap over saved selection and loads without autoplay', async () => {
    localStorage.setItem('dmvault-recap-progress-v1:r3', JSON.stringify({ position: 70, updatedAt: 99 }))
    const { wrapper, controls } = await mount('r2')
    expect(controls.playlist.value.map(item => item.id)).toEqual(['r1', 'r2', 'r3'])
    expect(loadSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2', kind: 'VIDEO', recapProgressId: 'r2' }), { presentation: 'page' })
    expect(playSource).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('keeps the queue and resume resolver after unmount, and reflects global selections in the share URL', async () => {
    const items = ref<WatchRecap[]>(recaps.map(item => ({ ...item, artifactId: `artifact-${item.id}` })))
    const { wrapper, controls } = await mount('r1', items)
    expect(queue.value?.ids).toEqual(['r1', 'r2', 'r3'])
    const next = await queue.value!.resolve('r2')
    expect(next).toMatchObject({ id: 'r2', kind: 'VIDEO', recapProgressId: 'r2' })
    state.value.source = next
    await flushPromises()
    expect(controls.selectedId.value).toBe('r2')
    expect(harness.replace).toHaveBeenLastCalledWith({ query: { recap: 'r2' } })
    controls.autoAdvance.value = false
    expect(queue.value?.autoAdvance).toBe(false)
    wrapper.unmount()
    // Nuxt purges the route resource after its last subscriber unmounts.
    items.value = []
    resolvePlayback.mockReturnValue(null)
    expect(await queue.value!.resolve('r3')).toMatchObject({ id: 'r3', src: '/api/artifacts/artifact-r3/stream' })
  })

  it('keeps sort and filter in the URL and plays the queue in that order, keeping a filtered-out current recap', async () => {
    // Apply URL changes the way the router would.
    harness.replace.mockImplementation(async (location: { query?: Record<string, string | undefined> }) => { if (location?.query) Object.assign(harness.route!.query, location.query) })
    const { wrapper, controls } = await mount('r2')
    await controls.choose('r2')
    controls.newestFirst.value = true
    expect(harness.replace).toHaveBeenLastCalledWith({ query: { recap: 'r2', sort: 'newest' } })
    await flushPromises()
    expect(queue.value?.ids).toEqual(['r3', 'r2', 'r1'])
    expect(controls.next.value?.id).toBe('r1')
    controls.kind.value = 'VIDEO'
    expect(harness.replace).toHaveBeenLastCalledWith({ query: { recap: 'r2', sort: 'newest', type: 'video' } })
    await flushPromises()
    expect(queue.value?.ids).toEqual(['r2'])
    controls.kind.value = 'AUDIO'
    await flushPromises()
    // The playing video is hidden; its queue stays until another recap is chosen.
    expect(controls.playlist.value.map(item => item.id)).toEqual(['r3', 'r1'])
    expect(queue.value?.ids).toEqual(['r2'])
    expect(controls.selected.value?.id).toBe('r2')
    expect(controls.error.value).toBe('')
    wrapper.unmount()
  })

  it('shows unavailable shared IDs without selecting a different recap', async () => {
    const { wrapper, controls } = await mount('removed')
    expect(controls.error.value).toContain('no longer available')
    expect(resolvePlayback).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('ignores a late playback response when the user chooses another recap', async () => {
    const { wrapper, controls } = await mount()
    let finish!: (value: { url: string }) => void
    resolvePlayback.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const first = controls.choose('r2')
    await controls.choose('r3')
    finish({ url: 'https://example.test/stale.mp4' })
    await first
    expect(state.value.source?.id).toBe('r3')
    expect(playSource).toHaveBeenCalledTimes(1)

    resolvePlayback.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const interrupted = controls.select('r2')
    state.value.source = { id: 'other', title: 'Other media', kind: 'AUDIO', src: '/other.mp3' }
    state.value.playToken++
    finish({ url: 'https://example.test/interrupted.mp4' })
    await interrupted
    expect(state.value.source.id).toBe('other')
    expect(controls.loading.value).toBe(false)
    expect(controls.error.value).toBe('')
    wrapper.unmount()
  })

  it('tracks the selected source and loads replacement artifacts or media kinds without autoplay', async () => {
    const items = ref<WatchRecap[]>(recaps.map(item => ({ ...item, artifactId: `artifact-${item.id}` })))
    resolvePlayback.mockImplementation(id => {
      const recap = items.value.find(item => item.id === id)
      return recap ? { url: `/api/artifacts/${recap.artifactId}/stream` } : null
    })
    state.value.source = { id: 'r1', recapProgressId: 'r1', title: 'Session 1', kind: 'AUDIO', src: '/api/artifacts/artifact-r1/stream' }
    const { wrapper, controls } = await mount('r1', items)
    expect(controls.active.value).toBe(true)
    state.value.autoplay = true
    expect(controls.loading.value).toBe(true)
    state.value.autoplay = false
    expect(controls.loading.value).toBe(false)

    state.value.source = { ...state.value.source!, src: '/different-source.mp3' }
    expect(controls.active.value).toBe(false)
    await controls.select('r1', false)
    expect(state.value.source?.src).toBe('/api/artifacts/artifact-r1/stream')
    items.value.find(item => item.id === 'r1')!.artifactId = 'replacement'
    await flushPromises()
    expect(stop).toHaveBeenCalledOnce()
    expect(state.value.source?.src).toBe('/api/artifacts/replacement/stream')
    expect(controls.active.value).toBe(true)
    items.value.find(item => item.id === 'r1')!.mimeType = 'video/mp4'
    await flushPromises()
    expect(state.value.source?.kind).toBe('VIDEO')
    expect(playSource).not.toHaveBeenCalled()

    state.value.source = { id: 'elsewhere', title: 'Other media', kind: 'AUDIO', src: '/other.mp3' }
    stop.mockClear()
    items.value = items.value.filter(item => item.id !== 'r1')
    await flushPromises()
    expect(controls.error.value).toContain('no longer available')
    expect(controls.active.value).toBe(false)
    expect(stop).not.toHaveBeenCalled()
    element.value!.dispatchEvent(new Event('ended'))
    await flushPromises()
    expect(playSource).not.toHaveBeenCalled()
    wrapper.unmount()
    expect(stop).not.toHaveBeenCalled()
  })

  it('ignores a resolver result for an artifact replaced under the same recap ID', async () => {
    const items = ref<WatchRecap[]>(recaps.map(item => ({ ...item, artifactId: `artifact-${item.id}` })))
    resolvePlayback.mockImplementation(id => ({ url: `/api/artifacts/${items.value.find(item => item.id === id)!.artifactId}/stream` }))
    const { wrapper, controls } = await mount('r1', items)
    let finish!: (value: { url: string }) => void
    resolvePlayback.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = controls.select('r1')
    items.value.find(item => item.id === 'r1')!.artifactId = 'replacement'
    await flushPromises()
    expect(state.value.source?.src).toBe('/api/artifacts/replacement/stream')
    finish({ url: '/api/artifacts/old/stream' })
    await pending
    expect(state.value.source?.src).toBe('/api/artifacts/replacement/stream')
    expect(playSource).not.toHaveBeenCalled()
    expect(controls.loading.value).toBe(false)
    wrapper.unmount()
  })

  it('reports playback failures and permits retry', async () => {
    resolvePlayback.mockRejectedValueOnce(new Error('offline'))
    const { wrapper, controls } = await mount()
    expect(controls.error.value).toContain('Try again')
    await controls.select('r1')
    expect(controls.error.value).toBe('')
    expect(state.value.source?.id).toBe('r1')
    wrapper.unmount()
  })

  it.each([['/public/shared-campaign', 'recaps'], ['/campaigns/c1', 'watch']])('copies a stable recap link for %s', async (basePath, page) => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const wrapper = await mountSuspended(RecapLinks, { props: { basePath, recapId: 'r2' } })
    expect(wrapper.find('a').attributes('href')).toBe(`${basePath}/${page}?recap=r2`)
    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${basePath}/${page}?recap=r2`)
    expect(wrapper.text()).toContain('Link copied')
    wrapper.unmount()
  })
})
