<script setup lang="ts">
import { computed } from 'vue'
import CellPopover from '@/components/ui/CellPopover.vue'
import { money, number } from '@/utils/format'
import type { ApiKey } from '@/types'

const props = defineProps<{ item: ApiKey; meterOnly?: boolean }>()
const periods = computed(() => {
  const key = props.item
  return (['daily', 'monthly'] as const).map(period => {
    const usage = key.usage?.[period]
    return {
      label: period === 'daily' ? '每日' : '每月',
      metrics: [
        { label: '请求', value: usage?.requests, limit: key[`${period}Requests`], unknown: false, format: number },
        { label: 'Tokens', value: usage?.tokens, limit: key[`${period}Tokens`], unknown: Boolean(usage?.unknownTokens), format: number },
        { label: '费用', value: usage?.cost, limit: key[`${period}Budget`], unknown: Boolean(usage?.unknownCost), format: money },
      ],
    }
  })
})
const meter = computed(() => {
  const limited = periods.value[0]!.metrics.filter(m => m.limit && m.limit > 0)
  if (!limited.length) return null
  const highest = Math.max(0, ...limited.map(m => (m.value ?? 0) / m.limit!))
  const unknown = limited.some(m => m.unknown || m.value == null)
  const tone = highest >= 1 ? 'danger' : highest >= 0.8 || unknown ? 'warning' : 'accent'
  return { width: Math.min(100, highest * 100), label: unknown ? '用量未知' : `${Math.floor(highest * 100 + 1e-9)}%`, tone }
})
</script>

<template>
  <div class="quota-cell">
    <div v-if="!meterOnly" class="quota-line">
      <span class="cell-primary-num">{{ number(item.usage?.daily.requests) }} 次</span>
      <span class="muted" :title="item.usage?.daily.unknownCost ? '部分请求的费用未知' : undefined">
        {{ item.usage?.daily.unknownCost ? '费用不全' : money(item.usage?.daily.cost) }}
      </span>
    </div>
    <CellPopover :label="`${item.name}：日/月配额${meter ? `，${meter.label}` : ''}`">
      <template #trigger>
        <span v-if="meter" class="quota-meter-wrap">
          <span class="quota-track" aria-hidden="true"><span :class="['quota-fill', `fill-${meter.tone}`]" :style="{ width: `${meter.width}%` }" /></span>
          <span :class="['quota-caption', `text-${meter.tone}`]">{{ meter.label }}</span>
        </span>
        <span v-else class="quota-caption">日/月明细</span>
      </template>
      <div class="quota-popover-grid">
        <div v-for="period in periods" :key="period.label" class="quota-popover-period">
          <strong>{{ period.label }}用量 / 上限</strong>
          <div v-for="metric in period.metrics" :key="metric.label" class="quota-line">
            <span>{{ metric.label }}</span>
            <b>{{ metric.format(metric.value) }}{{ metric.unknown ? '（部分未知）' : '' }} / {{ metric.limit ? metric.format(metric.limit) : '不限' }}</b>
          </div>
        </div>
      </div>
    </CellPopover>
  </div>
</template>
