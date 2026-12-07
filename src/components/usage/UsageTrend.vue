<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useElementWidth } from '@/composables/useElementWidth'
import { number } from '@/utils/format'
import type { Stats } from '@/types'

const props = defineProps<{ buckets: Stats['buckets'] }>()
const stage = ref<HTMLElement | null>(null)
const width = useElementWidth(stage)
const svgWidth = computed(() => Math.round(width.value) || 300)
const height = 194, plotTop = 14, plotHeight = 148, baseline = plotTop + plotHeight, right = 6
const peak = computed(() => Math.max(0, ...props.buckets.map(b => b.requests)))
const scale = computed(() => Math.max(1, peak.value))
const left = computed(() => Math.max(30, number(scale.value).length * 7 + 12))
const plotWidth = computed(() => Math.max(1, svgWidth.value - left.value - right))
const yTicks = computed(() => {
  const max = scale.value, midpoint = Math.floor(max / 2)
  return [max, ...(midpoint > 0 ? [midpoint] : []), 0].map(value => ({ value, y: baseline - value / max * plotHeight }))
})

const bars = computed(() => {
  const slot = plotWidth.value / props.buckets.length
  const barWidth = Math.min(24, slot * 0.65)
  return props.buckets.map((bucket, index) => {
    const center = left.value + slot * (index + 0.5)
    const disconnected = bucket.disconnected ?? 0
    let bottom = baseline
    const segments = [
      { name: 'primary', count: Math.max(0, bucket.requests - bucket.errors - disconnected) },
      { name: 'disconnected', count: disconnected },
      { name: 'error', count: bucket.errors },
    ].filter(segment => segment.count > 0).map(segment => {
      const height = segment.count / scale.value * plotHeight
      bottom -= height
      return { name: segment.name, height, y: bottom }
    })
    return { ...bucket, index, slot, center, width: barWidth, x: center - barWidth / 2, segments }
  })
})

const timeFormat = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const xTicks = computed(() => {
  const list = bars.value
  const count = Math.min(4, Math.max(1, Math.floor(plotWidth.value / 86)), list.length)
  return Array.from({ length: count }, (_, index) => {
    const bar = list[count === 1 ? Math.floor(list.length / 2) : Math.round(index * (list.length - 1) / (count - 1))]!
    const first = count > 1 && index === 0, last = count > 1 && index === count - 1
    return { ts: bar.ts, x: first ? left.value : last ? svgWidth.value - right : bar.center, anchor: first ? 'start' : last ? 'end' : 'middle' }
  })
})

const hoverIndex = ref<number | null>(null), focusIndex = ref<number | null>(null)
const activeBar = computed(() => bars.value[hoverIndex.value ?? focusIndex.value ?? -1])
const tooltipWidth = computed(() => Math.min(180, Math.max(0, svgWidth.value - 8)))
const tooltipLeft = computed(() => {
  const x = activeBar.value?.center ?? 0
  const proposed = x + tooltipWidth.value + 16 < svgWidth.value ? x + 12 : x - tooltipWidth.value - 12
  return Math.max(4, Math.min(proposed, svgWidth.value - tooltipWidth.value - 4))
})
function selectFirst() {
  focusIndex.value = bars.value.length ? Math.max(0, bars.value.findIndex(bar => bar.requests > 0)) : null
}
watch(() => props.buckets, () => {
  hoverIndex.value = null
  if (focusIndex.value != null && focusIndex.value >= bars.value.length) selectFirst()
})
function navigateChart(event: KeyboardEvent) {
  if (!bars.value.length) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const last = bars.value.length - 1, index = focusIndex.value ?? 0
  hoverIndex.value = null
  focusIndex.value = event.key === 'Home' ? 0 : event.key === 'End' ? last : Math.max(0, Math.min(last, index + (event.key === 'ArrowLeft' ? -1 : 1)))
}
</script>

<template>
  <div class="trend-plot">
    <div class="chart-header">
      <h3 class="side-panel-title">请求量趋势</h3>
      <span class="chart-peak">单桶峰值 {{ number(peak) }}</span>
    </div>
    <div class="chart-legend">
      <span><i class="legend-primary" />成功</span>
      <span><i class="legend-disconnected" />客户端断开</span>
      <span><i class="legend-red" />失败</span>
    </div>
    <div
      ref="stage" class="chart-stage" role="group" :tabindex="bars.length ? 0 : undefined"
      aria-label="请求量趋势，使用左右方向键查看各时间段"
      @focus="selectFirst" @blur="focusIndex = null" @keydown="navigateChart" @pointerleave="hoverIndex = null"
    >
      <svg :viewBox="`0 0 ${svgWidth} ${height}`" class="usage-chart" aria-hidden="true">
        <g v-for="tick in yTicks" :key="tick.value">
          <line :x1="left" :y1="tick.y" :x2="svgWidth - right" :y2="tick.y" class="chart-grid-line" />
          <text :x="left - 8" :y="tick.y + 3.5" text-anchor="end" class="chart-axis-label">{{ number(tick.value) }}</text>
        </g>
        <text v-if="!bars.length" :x="svgWidth / 2" :y="plotTop + plotHeight / 2" text-anchor="middle" class="chart-axis-label">暂无趋势数据</text>
        <g v-for="bar in bars" :key="bar.ts">
          <rect v-if="!bar.requests" :x="bar.x" :y="baseline - 2" :width="bar.width" height="2" class="chart-zero-stub" />
          <rect v-for="segment in bar.segments" :key="segment.name" :x="bar.x" :width="bar.width" :y="segment.y" :height="segment.height" :class="`chart-${segment.name}`" />
          <rect
            :x="bar.center - bar.slot / 2" :y="plotTop" :width="bar.slot" :height="plotHeight"
            fill="transparent" class="chart-hit-slot" @pointerenter="hoverIndex = bar.index" @pointerdown="hoverIndex = bar.index"
          />
        </g>
        <line v-if="activeBar" :x1="activeBar.center" :x2="activeBar.center" :y1="plotTop" :y2="baseline" class="chart-crosshair" />
        <text v-for="tick in xTicks" :key="tick.ts" :x="tick.x" :y="height - 6" :text-anchor="tick.anchor" class="chart-axis-label">{{ timeFormat.format(tick.ts) }}</text>
      </svg>
      <div v-if="activeBar" class="chart-tooltip" :style="{ left: `${tooltipLeft}px`, width: `${tooltipWidth}px` }" :role="focusIndex != null ? 'status' : undefined">
        <div class="tooltip-time">{{ timeFormat.format(activeBar.ts) }}</div>
        <div class="tooltip-row"><span>总请求</span><strong>{{ number(activeBar.requests) }}</strong></div>
        <div class="tooltip-row"><span>失败</span><strong :class="{ 'text-danger': activeBar.errors > 0 }">{{ number(activeBar.errors) }}</strong></div>
        <div class="tooltip-row"><span>客户端断开</span><strong>{{ number(activeBar.disconnected) }}</strong></div>
        <div class="tooltip-row"><span>已知 Tokens</span><strong>{{ number(activeBar.tokens) }}</strong></div>
      </div>
    </div>
  </div>
</template>
