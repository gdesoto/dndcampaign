import type { MediaKind, MediaSource } from '~/composables/useMediaPlayer'
import { readRecapProgress } from '~/utils/recap-progress'
import { recapKind, sortRecapsByReverseSessionNumber } from '~/utils/recaps'
import { artifactStreamUrl } from '~/utils/artifact'

export type WatchRecap = {
  id: string
  artifactId?: string
  filename: string
  mimeType?: string
  createdAt: string
  session: { id: string; title: string; sessionNumber?: number | null; playedAt?: string | null }
}

export type ResolveRecapPlayback = (id: string) => { url: string } | null | Promise<{ url: string } | null>

const sameRecap = (left: WatchRecap | undefined, right: WatchRecap | undefined) =>
  left?.id === right?.id && left?.artifactId === right?.artifactId && left?.mimeType === right?.mimeType

const sameSource = (left: MediaSource | null, right: MediaSource | null) =>
  Boolean(left && right && left.id === right.id && left.src === right.src && left.kind === right.kind)

export const useRecapWatch = (options: {
  recaps: Ref<WatchRecap[] | null | undefined>
  resolvePlayback: ResolveRecapPlayback
  queueKey: string
}) => {
  const route = useRoute()
  const router = useRouter()
  const player = useMediaPlayer()
  const chronological = computed(() => sortRecapsByReverseSessionNumber(options.recaps.value).reverse())
  // Sort and filter live in the URL (?sort=newest, ?type=audio|video), like other filtered lists.
  const setQuery = (changes: Record<string, string | undefined>) => router.replace({ query: { ...route.query, ...changes } })
  const newestFirst = computed({
    get: () => route.query.sort === 'newest',
    set: (value: boolean) => { void setQuery({ sort: value ? 'newest' : undefined }) },
  })
  // Filtering only applies when the playlist has both kinds.
  const canFilter = computed(() => new Set(chronological.value.map(item => recapKind(item.mimeType))).size > 1)
  const kind = computed({
    get: (): MediaKind | undefined => {
      if (!canFilter.value) return undefined
      return route.query.type === 'video' ? 'VIDEO' : route.query.type === 'audio' ? 'AUDIO' : undefined
    },
    set: (value: MediaKind | undefined) => { void setQuery({ type: value?.toLowerCase() }) },
  })
  // The visible order and filter are also the queue order.
  const playlist = computed(() => {
    const items = kind.value ? chronological.value.filter(item => recapKind(item.mimeType) === kind.value) : chronological.value
    return newestFirst.value ? [...items].reverse() : items
  })
  const selectedId = ref('')
  const selected = computed(() => chronological.value.find(item => item.id === selectedId.value))
  const selectedIndex = computed(() => playlist.value.findIndex(item => item.id === selectedId.value))
  const next = computed(() => playlist.value[selectedIndex.value + 1])
  const previous = computed(() => playlist.value[selectedIndex.value - 1])
  const resolving = ref(false)
  const error = ref('')
  const pendingAutoAdvance = ref(true)
  const autoAdvance = computed({
    get: () => player.queue.value?.key === options.queueKey ? player.queue.value.autoAdvance : pendingAutoAdvance.value,
    set: (value: boolean) => {
      pendingAutoAdvance.value = value
      if (player.queue.value?.key === options.queueKey) player.queue.value.autoAdvance = value
    },
  })
  const resolvedPlayback = shallowRef<{ recap: WatchRecap; source: MediaSource } | null>(null)
  let requestedRecap: WatchRecap | undefined
  const active = computed(() => Boolean(selected.value) && sameRecap(selected.value, resolvedPlayback.value?.recap)
    && sameSource(resolvedPlayback.value?.source || null, player.state.value.source))
  const loading = computed(() => resolving.value || (active.value && player.state.value.autoplay))
  let requestToken = 0
  let disposed = false

  const select = async (id: string, autoplay = true, fromStart = false) => {
    const token = ++requestToken
    selectedId.value = id
    error.value = ''
    resolving.value = false
    const item = chronological.value.find(item => item.id === id)
    const recap = item ? { ...item } : undefined
    requestedRecap = recap
    if (!recap) {
      resolvedPlayback.value = null
      error.value = 'This recap is no longer available in this playlist. Choose another recap below.'
      return
    }
    const isCurrent = () => !disposed && token === requestToken
      && sameRecap(recap, chronological.value.find(item => item.id === id))
    const playerToken = player.state.value.playToken
    resolving.value = true
    try {
      const result = options.resolvePlayback(id)
      const playback = result instanceof Promise ? await result : result
      if (!isCurrent() || playerToken !== player.state.value.playToken) return
      if (!playback?.url) throw new Error('Unable to load recap playback.')
      const source: MediaSource = {
        id, recapProgressId: id, title: recap.session.title || recap.filename,
        subtitle: `Session ${recap.session.sessionNumber ?? '-'}`,
        kind: recapKind(recap.mimeType),
        src: playback.url,
        startTime: fromStart ? 0 : undefined,
      }
      resolvedPlayback.value = { recap, source }
      const items = [...chronological.value]
      const resolvePlayback = options.resolvePlayback
      const nextQueue = {
        key: options.queueKey,
        ids: playlist.value.map(item => item.id),
        autoAdvance: autoAdvance.value,
        resolve: async (id: string): Promise<MediaSource> => {
          const nextRecap = items.find(item => item.id === id)
          // Nuxt disposes the watch page's async data after navigation. Private
          // items already carry their stream identity; retain that queue snapshot.
          const nextPlayback = nextRecap?.artifactId
            ? { url: artifactStreamUrl(nextRecap.artifactId) }
            : await resolvePlayback(id)
          if (!nextRecap || !nextPlayback?.url) throw new Error('Recap is no longer available.')
          return {
            id, recapProgressId: id, title: nextRecap.session.title || nextRecap.filename,
            subtitle: `Session ${nextRecap.session.sessionNumber ?? '-'}`,
            kind: recapKind(nextRecap.mimeType),
            src: nextPlayback.url,
          }
        },
      }
      if (autoplay) {
        player.queue.value = nextQueue
        return player.playSource(source, { presentation: 'page' })
      }
      player.loadSource(source, { presentation: 'page' })
      if (sameSource(source, player.state.value.source)) player.queue.value = nextQueue
    } catch {
      if (isCurrent() && playerToken === player.state.value.playToken) error.value = 'Unable to load this recap. Try again or choose another recap.'
    } finally {
      if (isCurrent()) resolving.value = false
    }
  }

  const choose = async (id: string, fromStart = false) => {
    // Set selection before updating the URL so the route watcher does not load twice.
    const pending = select(id, true, fromStart)
    await router.push({ query: { ...route.query, recap: id } })
    await pending
  }

  const mounted = ref(false)
  onMounted(() => { mounted.value = true })
  watch([mounted, () => route.query.recap, () => chronological.value.map(item => [item.id, item.artifactId, item.mimeType])], ([ready, query]) => {
    if (!ready) return
    const items = chronological.value
    const explicit = typeof query === 'string' ? query : ''
    const recent = items.map(item => ({ id: item.id, saved: readRecapProgress(item.id) }))
      .filter(item => item.saved).sort((a, b) => b.saved!.updatedAt - a.saved!.updatedAt)[0]
    const playingId = player.queue.value?.key === options.queueKey ? player.state.value.source?.id : undefined
    const id = explicit || playingId || recent?.id || items[0]?.id || selectedId.value
    const recap = items.find(item => item.id === id)
    if (id !== selectedId.value || !sameRecap(recap, requestedRecap)) {
      if (!sameRecap(items.find(item => item.id === selectedId.value), requestedRecap)
        && player.state.value.presentation === 'page' && sameSource(resolvedPlayback.value?.source || null, player.state.value.source)) {
        player.stop()
      }
      void select(id, false)
    }
  }, { immediate: true })

  // The global player advances even after this view unmounts. Keep its visible
  // selection and share URL in sync only while the playlist view is mounted.
  watch(() => player.state.value.source, (source) => {
    if (!source || player.queue.value?.key !== options.queueKey) return
    const recap = chronological.value.find(item => item.id === source.id)
    if (!recap || source.id === selectedId.value) return
    selectedId.value = source.id
    requestedRecap = recap
    resolvedPlayback.value = { recap, source }
    void router.replace({ query: { ...route.query, recap: source.id } })
  })
  // Re-sorting or filtering reorders the active queue in place. A queue whose
  // current recap was filtered out is kept, so playback can still advance.
  watch(() => playlist.value.map(item => item.id), (ids) => {
    const queue = player.queue.value
    if (queue?.key === options.queueKey && ids.includes(player.state.value.source?.id || '')) queue.ids = ids
  })
  onBeforeUnmount(() => { disposed = true; requestToken++ })

  return { player, playlist, recaps: chronological, newestFirst, kind, canFilter, selected, selectedId, next, previous, loading, error, active, autoAdvance, choose, select }
}
