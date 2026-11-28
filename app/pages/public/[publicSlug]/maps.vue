<script setup lang="ts">
const { publicSlug, publicCampaign } = await usePublicCampaignPageContext()

const {
  data: maps,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () => `public-campaign-maps-${publicSlug.value}`,
  () => publicCampaign.getMaps(publicSlug.value)
)

const selectedMapSlug = ref('')
const selectedFeatureIds = ref<string[]>([])
const glossaryPointsOnly = ref(false)
const glossaryDefaultAppliedForMapSlug = ref('')
const layerModalOpen = ref(false)

watch(
  () => maps.value,
  (value) => {
    if (value?.length && !selectedMapSlug.value) {
      selectedMapSlug.value = value.find((entry) => entry.isPrimary)?.slug || value[0]!.slug
    }
  },
  { immediate: true }
)

watch(
  selectedMapSlug,
  (value, previous) => {
    if (value !== previous) {
      glossaryDefaultAppliedForMapSlug.value = ''
    }
  },
)

const {
  data: mapViewer,
  pending: viewerPending,
  error: viewerError,
  refresh: refreshViewer,
} = await useAsyncData(
  () => `public-campaign-map-viewer-${publicSlug.value}-${selectedMapSlug.value}`,
  async () => {
    if (!selectedMapSlug.value) return null
    return publicCampaign.getMapViewer(publicSlug.value, selectedMapSlug.value)
  },
  { watch: [selectedMapSlug] }
)

const activeLayers = ref<import('#shared/schemas/map').MapFeatureType[]>([
  'burg',
  'marker',
])

watch(
  [selectedMapSlug, mapViewer],
  ([mapSlug, viewer]) => {
    if (!mapSlug || !viewer) return
    if (glossaryDefaultAppliedForMapSlug.value === mapSlug) return

    glossaryPointsOnly.value = viewer.features.some((feature) =>
      Boolean(feature.properties.glossaryLinkedOrMatched),
    )
    glossaryDefaultAppliedForMapSlug.value = mapSlug
  },
  { immediate: true },
)

const updateSelectedFeatureIds = (value: string[]) => {
  selectedFeatureIds.value = value
}

const openLayerModal = () => {
  layerModalOpen.value = true
}
</script>

<template>
  <div class="min-w-0 space-y-4">
    <CampaignPageHeader title="Maps" :count="maps?.length">
      <template v-if="maps?.length" #actions>
        <UCheckbox
          v-model="glossaryPointsOnly"
          label="Show glossary features only"
          :disabled="!selectedMapSlug"
        />
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          icon="i-lucide-filter"
          :disabled="!selectedMapSlug"
          title="Layers"
          aria-label="Open map layer filters"
          @click="openLayerModal"
        />
      </template>
    </CampaignPageHeader>

    <SharedResourceState :pending="pending" :error="error" :has-data="Boolean(maps)" :empty="!maps?.length" error-message="Unable to load maps." empty-message="No maps shared yet." @retry="refresh">
      <div class="grid gap-3 sm:grid-cols-2">
        <button
          v-for="map in maps"
          :key="map.slug"
          type="button"
          class="rounded-lg border border-default bg-elevated/20 p-3 text-left transition"
          :class="selectedMapSlug === map.slug ? 'border-primary/60 bg-primary/10' : ''"
          @click="selectedMapSlug = map.slug"
        >
          <div class="flex flex-wrap items-center gap-2">
            <p class="text-sm font-semibold">{{ map.name }}</p>
            <UBadge v-if="map.isPrimary" color="primary" variant="subtle">Primary</UBadge>
          </div>
        </button>
      </div>

      <SharedResourceState :pending="viewerPending" :error="viewerError" :has-data="Boolean(mapViewer)" error-message="Unable to load this map." @retry="refreshViewer">
        <template #loading>
          <USkeleton class="h-96" />
        </template>
        <MapsViewer
          v-if="mapViewer"
          :viewer="mapViewer"
          :svg-background-url="publicCampaign.getMapSvgUrl(publicSlug, selectedMapSlug)"
          :active-layers="activeLayers"
          :selected-feature-ids="selectedFeatureIds"
          :glossary-points-only="glossaryPointsOnly"
          @update:selected-feature-ids="updateSelectedFeatureIds"
        />
      </SharedResourceState>
    </SharedResourceState>

    <UModal
      v-model:open="layerModalOpen"
      title="Viewer layers"
      description="Show or hide map feature layers in the viewer."
    >
      <template #content>
        <MapsLayerPanel v-model="activeLayers" />
      </template>
    </UModal>
  </div>
</template>
