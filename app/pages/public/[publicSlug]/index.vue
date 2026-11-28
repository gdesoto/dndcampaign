<script setup lang="ts">
import { formatSessionDate } from '~/utils/session-date'
import { sortRecapsByReverseSessionNumber } from '~/utils/recaps'
import { recapWatchLink } from '~/utils/recap-links'

const { publicSlug, publicCampaign, overview } = await usePublicCampaignPageContext()
const base = computed(() => `/public/${publicSlug.value}`)
const shared = computed(() => overview.value?.sections)

// Sections the owner has not shared return 404, so only shared ones are fetched.
function loadShared<T>(name: string, isShared: () => boolean | undefined, load: (slug: string) => Promise<T>) {
  return useAsyncData(
    () => `public-campaign-overview-${name}-${publicSlug.value}`,
    async () => (isShared() ? load(publicSlug.value) : null),
  )
}

const [
  { data: recaps, pending: recapsPending, error: recapsError, refresh: refreshRecaps },
  { data: sessions, pending: sessionsPending, error: sessionsError, refresh: refreshSessions },
  { data: quests, pending: questsPending, error: questsError, refresh: refreshQuests },
  { data: milestones, pending: milestonesPending, error: milestonesError, refresh: refreshMilestones },
] = await Promise.all([
  loadShared('recaps', () => shared.value?.showRecaps, publicCampaign.getRecaps),
  loadShared('sessions', () => shared.value?.showSessions, publicCampaign.getSessions),
  loadShared('quests', () => shared.value?.showQuests, publicCampaign.getQuests),
  loadShared('milestones', () => shared.value?.showMilestones, publicCampaign.getMilestones),
])

const latestRecaps = computed(() => sortRecapsByReverseSessionNumber(recaps.value).slice(0, 3))
// The API lists sessions oldest first.
const recentSessions = computed(() => [...(sessions.value || [])].reverse().slice(0, 5))
const activeQuests = computed(() => (quests.value || []).filter(quest => quest.status === 'ACTIVE').slice(0, 5))
const openMilestones = computed(() => (milestones.value || []).filter(milestone => !milestone.isComplete).slice(0, 5))
const hasSummaries = computed(() =>
  Boolean(shared.value && (shared.value.showRecaps || shared.value.showSessions || shared.value.showQuests || shared.value.showMilestones))
)
</script>

<template>
  <div v-if="overview" class="min-w-0 space-y-4">
    <CampaignPageHeader title="Overview" />

    <UCard v-if="overview.campaign.description">
      <div class="flex items-start gap-4">
        <UIcon name="i-lucide-scroll-text" class="mt-1 size-7 shrink-0 text-primary" aria-hidden="true" />
        <p class="reading-copy min-w-0 whitespace-pre-line text-default">{{ overview.campaign.description }}</p>
      </div>
    </UCard>

    <div v-if="hasSummaries" class="grid items-start gap-4 lg:grid-cols-2">
      <SharedSummarySection v-if="shared?.showRecaps" title="Latest recaps" :to="`${base}/recaps`" :pending="recapsPending" :error="recapsError" :has-data="Boolean(recaps)" :empty="!latestRecaps.length" empty-message="No recaps yet." @retry="refreshRecaps">
        <ul class="divide-y divide-muted">
          <li v-for="recap in latestRecaps" :key="recap.id" class="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
            <div class="min-w-0">
              <p class="type-record break-words">{{ recap.session.title }}</p>
              <p class="mt-1 text-xs tabular-nums text-muted">Session {{ recap.session.sessionNumber ?? '—' }} · {{ formatSessionDate(recap.session.playedAt) }}</p>
            </div>
            <UButton :to="recapWatchLink(base, recap.id)" size="sm" color="neutral" variant="outline" icon="i-lucide-play" :aria-label="`Watch ${recap.session.title}`">Watch</UButton>
          </li>
        </ul>
      </SharedSummarySection>

      <SharedSummarySection v-if="shared?.showSessions" title="Recent sessions" :to="`${base}/sessions`" :pending="sessionsPending" :error="sessionsError" :has-data="Boolean(sessions)" :empty="!recentSessions.length" empty-message="No sessions yet." @retry="refreshSessions">
        <ul class="divide-y divide-muted">
          <li v-for="session in recentSessions" :key="`${session.title}-${session.createdAt}`" class="py-3 first:pt-0 last:pb-0">
            <p class="type-record break-words">{{ session.title }}</p>
            <p class="mt-1 text-xs tabular-nums text-muted">Session {{ session.sessionNumber ?? '—' }} · {{ formatSessionDate(session.playedAt) }}</p>
          </li>
        </ul>
      </SharedSummarySection>

      <SharedSummarySection v-if="shared?.showQuests" title="Active quests" :to="`${base}/quests`" :pending="questsPending" :error="questsError" :has-data="Boolean(quests)" :empty="!activeQuests.length" empty-message="No active quests." @retry="refreshQuests">
        <ul class="divide-y divide-muted">
          <li v-for="quest in activeQuests" :key="quest.id" class="py-3 first:pt-0 last:pb-0">
            <p class="type-record break-words">{{ quest.title }}</p>
            <p v-if="quest.description" class="mt-1 line-clamp-2 text-xs text-muted">{{ quest.description }}</p>
          </li>
        </ul>
      </SharedSummarySection>

      <SharedSummarySection v-if="shared?.showMilestones" title="Open milestones" :to="`${base}/milestones`" :pending="milestonesPending" :error="milestonesError" :has-data="Boolean(milestones)" :empty="!openMilestones.length" empty-message="No open milestones." @retry="refreshMilestones">
        <ul class="divide-y divide-muted">
          <li v-for="milestone in openMilestones" :key="`${milestone.title}-${milestone.createdAt}`" class="py-3 first:pt-0 last:pb-0">
            <p class="type-record break-words">{{ milestone.title }}</p>
          </li>
        </ul>
      </SharedSummarySection>
    </div>

    <UCard v-else-if="!overview.campaign.description" variant="soft" class="text-center">
      <p role="status" class="text-sm text-muted">{{ shared && Object.values(shared).some(Boolean) ? 'Choose a section above.' : 'Nothing is shared yet.' }}</p>
    </UCard>
  </div>
</template>
