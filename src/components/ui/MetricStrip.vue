<script setup lang="ts">
import { NIcon } from 'naive-ui'
import type { Component } from 'vue'

export interface MetricSegment {
  value: number
  tone: 'positive' | 'warning' | 'danger' | 'muted' | 'accent'
  label: string
}

export interface Metric {
  label: string
  value: string | number
  total?: string | number
  sub?: string
  icon?: Component
  tone?: 'warning' | 'accent' | 'positive' | 'danger'
  segments?: MetricSegment[]
  actionLabel?: string
  onAction?: () => void
}

defineProps<{ items: Metric[]; label: string }>()
</script>

<template>
  <dl class="metric-strip" :class="[`metric-cols-${items.length}`, { 'metric-strip-four': items.length === 4 }]" :aria-label="label">
    <div v-for="item in items" :key="item.label" class="metric-item" :class="[item.tone, { 'metric-no-icon': !item.icon }]">
      <div class="metric-top">
        <dt>{{ item.label }}</dt>
        <span v-if="item.icon" class="metric-icon" aria-hidden="true"><n-icon :component="item.icon" :size="16" /></span>
      </div>
      <dd class="metric-val-row">
        <span class="metric-number">{{ item.value }}<small v-if="item.total != null"> / {{ item.total }}</small></span>
        <button v-if="item.actionLabel && item.onAction" type="button" class="metric-action-btn" @click="item.onAction">{{ item.actionLabel }}</button>
      </dd>
      <div v-if="item.segments?.length" class="metric-segments" aria-hidden="true">
        <span
          v-for="(seg, idx) in item.segments.filter(s => s.value > 0)"
          :key="idx"
          :class="['metric-seg', `seg-${seg.tone}`]"
          :style="{ flexGrow: seg.value }"
          :title="`${seg.label}: ${seg.value}`"
        />
      </div>
      <p v-else-if="item.sub" class="metric-sub">{{ item.sub }}</p>
    </div>
  </dl>
</template>
