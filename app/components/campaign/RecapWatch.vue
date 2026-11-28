<script setup lang="ts">
import type { WatchRecap, ResolveRecapPlayback } from '~/composables/useRecapWatch'
import { formatSessionDate } from '~/utils/session-date'
import { copyRecapLink } from '~/utils/recap-links'
import { recapKind } from '~/utils/recaps'

const props = defineProps<{
  recaps: WatchRecap[] | null | undefined
  basePath: string
  resolvePlayback: ResolveRecapPlayback
}>()
const { playlist, recaps: allRecaps, newestFirst, kind, canFilter, selected, selectedId, next, previous, loading, error, active, autoAdvance, choose, select } = useRecapWatch({
  recaps: toRef(props, 'recaps'),
  resolvePlayback: props.resolvePlayback,
  queueKey: props.basePath,
})
const kindLabels = { AUDIO: 'audio', VIDEO: 'video' } as const
const kindIcons = { AUDIO: 'i-lucide-headphones', VIDEO: 'i-lucide-video' } as const
const kindOptions = [
  { label: 'All recaps', value: 'all' as const, icon: 'i-lucide-list' },
  { label: 'Audio only', value: 'AUDIO' as const, icon: kindIcons.AUDIO },
  { label: 'Video only', value: 'VIDEO' as const, icon: kindIcons.VIDEO },
]
const kindChoice = computed({
  get: (): string => kind.value ?? 'all',
  set: (value: string) => { kind.value = value === 'AUDIO' || value === 'VIDEO' ? value : undefined },
})
const toast = useToast()
const copyLink = async (recapId: string) => {
  try {
    await copyRecapLink(props.basePath, recapId)
    toast.add({ title: 'Recap link copied', color: 'success' })
  } catch {
    toast.add({ title: 'Unable to copy the link', description: 'Open the recap and copy its address from your browser.', color: 'error' })
  }
}
const playlistRows = new Map<string, HTMLLIElement>()
const playlistElement = useTemplateRef<HTMLOListElement>('playlistElement')

const setPlaylistRow = (id: string, element: unknown) => {
  if (element instanceof HTMLLIElement) playlistRows.set(id, element)
  else if (!element) playlistRows.delete(id)
}

watch([selectedId, playlist], async ([id]) => {
  if (!id) return
  await nextTick()
  const container = playlistElement.value
  const row = playlistRows.get(id)
  if (!container || !row) return

  // Scroll only the playlist; scrollIntoView also moves the page on mobile.
  const containerTop = container.getBoundingClientRect().top + container.clientTop
  const rowBounds = row.getBoundingClientRect()
  const offset = rowBounds.top < containerTop
    ? rowBounds.top - containerTop
    : Math.max(0, rowBounds.bottom - containerTop - container.clientHeight)

  if (offset) {
    container.scrollTo({
      top: container.scrollTop + offset,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }
}, { flush: 'post' })
</script>

<template>
  <div v-if="allRecaps.length" class="@container">
    <div class="grid items-start gap-6 @5xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section class="min-w-0 space-y-4" aria-label="Recap player">
        <div class="overflow-hidden rounded-xl border border-default bg-elevated">
          <div v-if="!active || recapKind(selected?.mimeType) !== 'VIDEO'" class="flex aspect-video flex-col items-center justify-center gap-4 bg-gradient-to-br from-primary/15 to-elevated p-6 text-center">
            <UIcon :name="loading ? 'i-lucide-loader-circle' : 'i-lucide-headphones'" class="size-14 text-primary" :class="loading ? 'animate-spin' : ''" aria-hidden="true" />
            <p class="font-display text-2xl text-highlighted">{{ selected?.session.title || 'Choose a recap' }}</p>
            <p v-if="loading" class="text-sm text-muted">Loading recap…</p>
          </div>
          <MediaPlayerDock :source-id="active ? selectedId : undefined" dock-id="recap-watch-dock" class="p-3" :class="!active ? 'hidden' : ''" />
        </div>
        <div>
          <h2 class="text-highlighted type-section">{{ selected?.session.title || (error ? 'Recap unavailable' : 'Choose a recap') }}</h2>
          <p v-if="selected" class="mt-1 text-sm text-muted">Session {{ selected.session.sessionNumber ?? '-' }} · {{ formatSessionDate(selected.session.playedAt) }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <UButton icon="i-lucide-skip-back" variant="outline" :disabled="!previous || loading" @click="() => { if (previous) void choose(previous.id) }">Previous</UButton>
          <UButton icon="i-lucide-skip-forward" variant="outline" :disabled="!next || loading" @click="() => { if (next) void choose(next.id) }">Next</UButton>
          <USwitch v-model="autoAdvance" label="Play next automatically" />
        </div>
        <div v-if="error" role="alert" class="space-y-2 text-sm text-error">
          <p>{{ error }}</p>
          <UButton v-if="selected" variant="outline" @click="() => select(selectedId)">Try again</UButton>
        </div>
      </section>
      <UCard class="min-w-0">
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-highlighted type-section">Session recaps</h2>
            <div class="flex items-center gap-1">
              <UTooltip text="Newest first">
                <UButton icon="i-lucide-arrow-down-1-0" :color="newestFirst ? 'primary' : 'neutral'" :variant="newestFirst ? 'soft' : 'ghost'" size="sm" aria-label="Newest first" :aria-pressed="newestFirst" @click="newestFirst = !newestFirst" />
              </UTooltip>
              <SharedChoiceMenu v-if="canFilter" v-model="kindChoice" label="Filter recaps" icon="i-lucide-list-filter" :items="kindOptions" :active="Boolean(kind)" />
            </div>
          </div>
        </template>
        <ol ref="playlistElement" class="max-h-[70vh] space-y-1 overflow-y-auto" aria-label="Session recap playlist">
          <li v-for="recap in playlist" :key="recap.id" :ref="element => setPlaylistRow(recap.id, element)">
            <SharedSelectableRow :selected="recap.id === selectedId" @select="choose(recap.id)">
              <UIcon :name="kindIcons[recapKind(recap.mimeType)]" class="size-5 shrink-0 text-primary" aria-hidden="true" />
              <span class="min-w-0">
                <span class="block truncate font-semibold">{{ recap.session.title }}<span class="sr-only">, {{ kindLabels[recapKind(recap.mimeType)] }}</span></span>
                <span class="block text-xs text-muted">Session {{ recap.session.sessionNumber ?? '-' }} · {{ formatSessionDate(recap.session.playedAt) }}</span>
              </span>
              <template #actions>
                <UTooltip text="Copy link">
                  <UButton icon="i-lucide-link" color="neutral" variant="ghost" size="sm" class="shrink-0" :aria-label="`Copy link to ${recap.session.title} ${kindLabels[recapKind(recap.mimeType)]} recap`" @click="copyLink(recap.id)" />
                </UTooltip>
              </template>
            </SharedSelectableRow>
          </li>
        </ol>
      </UCard>
    </div>
  </div>
  <UCard v-else><p class="text-sm text-muted">No recaps are available in this playlist.</p></UCard>
</template>
