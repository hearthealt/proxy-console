<script setup lang="ts">
import { NIcon } from 'naive-ui'
import type { Component } from 'vue'

export interface Metric {
  label: string
  value: string | number
  total?: string | number
  icon?: Component
  tone?: 'warning' | 'accent'
}

defineProps<{ items: Metric[]; label: string }>()
</script>

<template>
  <dl class="metric-strip" :class="{ 'metric-strip-four': items.length === 4 }" :aria-label="label">
    <div v-for="item in items" :key="item.label" class="metric-item" :class="[item.tone, { 'metric-no-icon': !item.icon }]">
      <span v-if="item.icon" class="metric-icon" aria-hidden="true"><n-icon :component="item.icon" :size="18" /></span>
      <dt>{{ item.label }}</dt>
      <dd>{{ item.value }}<small v-if="item.total != null"> / {{ item.total }}</small></dd>
    </div>
  </dl>
</template>
