<script setup lang="ts">
import { formatSessionDate } from '~/utils/session-date'

const { publicSlug, publicCampaign } = await usePublicCampaignPageContext()

const {
  data: sessions,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () => `public-campaign-sessions-${publicSlug.value}`,
  () => publicCampaign.getSessions(publicSlug.value)
)
</script>

<template>
  <div class="min-w-0 space-y-4">
    <CampaignPageHeader title="Sessions" :count="sessions?.length" />
    <SharedResourceState :pending="pending" :error="error" :has-data="Boolean(sessions)" :empty="!sessions?.length" error-message="Unable to load sessions." empty-message="No sessions shared yet." @retry="refresh">
      <SharedListItemCard
        v-for="session in sessions"
        :key="`${session.title}-${session.createdAt}`"
      >
        <p class="type-record break-words">Session #{{ session.sessionNumber || '?' }} · {{ session.title }}</p>
        <p class="text-xs text-muted">{{ formatSessionDate(session.playedAt) }}</p>
        <p v-if="session.notes" class="mt-1 text-xs text-muted line-clamp-3">{{ session.notes }}</p>
      </SharedListItemCard>
    </SharedResourceState>
  </div>
</template>
