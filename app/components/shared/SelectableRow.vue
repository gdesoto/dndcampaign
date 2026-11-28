<script setup lang="ts">
// One look for "pick one record from a list": the same hover on every row, and a
// gold edge plus gold text for the selection so the two never compete.
defineProps<{ selected?: boolean }>()
defineEmits<{ select: [] }>()
</script>

<template>
  <div class="flex min-w-0 items-center gap-1 rounded-r-md border-l-2 pr-1 transition-colors hover:bg-accented" :class="selected ? 'border-primary' : 'border-transparent'">
    <button type="button" class="flex min-w-0 flex-1 items-center gap-3 rounded-r-md px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-primary" :class="selected ? 'text-primary' : 'text-default'" :aria-current="selected ? 'true' : undefined" @click="$emit('select')">
      <slot />
    </button>
    <slot name="actions" />
  </div>
</template>
