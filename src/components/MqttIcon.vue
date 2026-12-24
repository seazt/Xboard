<script setup lang="ts">
withDefaults(
  defineProps<{
    size?: number
  }>(),
  { size: 28 },
)
</script>

<template>
  <span class="mqtt-icon" :style="{ width: `${size}px`, height: `${size}px`, borderRadius: `${Math.max(5, Math.round(size * 0.24))}px` }">
    <svg :width="Math.round(size * 0.72)" :height="Math.round(size * 0.72)" viewBox="0 0 24 24" fill="none">
      <circle cx="5.5" cy="18.5" r="2.3" fill="#fff" />
      <path d="M5.5 11a7.5 7.5 0 0 1 7.5 7.5" stroke="#fff" stroke-width="2.2" stroke-linecap="round" />
      <path d="M5.5 4a15 15 0 0 1 15 15" stroke="#fff" stroke-width="2.2" stroke-linecap="round" />
    </svg>
  </span>
</template>

<style scoped>
.mqtt-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #22d3ee 0%, #0891b2 100%);
  flex-shrink: 0;
  box-shadow: 0 2px 6px rgba(8, 145, 178, 0.22);
}
</style>
