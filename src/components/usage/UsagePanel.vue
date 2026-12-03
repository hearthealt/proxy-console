<script setup lang="ts">
import { computed, h, ref } from 'vue'
import { NDataTable, NEmpty, NIcon, NInput, type DataTableColumns } from 'naive-ui'
import { ChartBar, CircleCheck, Stack2, Clock, Search } from '@vicons/tabler'
import UsageFilters from './UsageFilters.vue'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import { useElementWidth } from '@/composables/useElementWidth'
import { duration, number, rate, money } from '@/utils/format'
import type { GroupSummary, Stats } from '@/types'

const props = defineProps<{ stats: Stats | null; loading: boolean }>()
const group = ref<'providers' | 'models' | 'keys'>('providers')
const groupSearch = ref('')
const labels = { providers: '渠道', models: '模型', keys: '密钥' }

const chartHost = ref<HTMLElement | null>(null)
const hostWidth = useElementWidth(chartHost)
const hoverIndex = ref<number | null>(null)

const svgW = computed(() => Math.max(300, Math.round(hostWidth.value || 720)))
const svgH = 194
const padLeft = 36
const padRight = 6
const padTop = 14
const plotH = 148
const baseLineY = padTop + plotH
const plotW = computed(() => Math.max(220, svgW.value - padLeft - padRight))

const buckets = computed(() => props.stats?.buckets || [])
const peakRequests = computed(() => buckets.value.length ? Math.max(...buckets.value.map(b => b.requests)) : 0)
const maxVal = computed(() => Math.max(1, peakRequests.value))

const yTicks = computed(() => [
  { y: padTop, label: number(maxVal.value) },
  { y: padTop + plotH * 0.5, label: maxVal.value > 1 ? number(Math.round(maxVal.value / 2)) : '' },
  { y: baseLineY, label: '0' },
])

const chartBars = computed(() => {
  const list = buckets.value
  if (!list.length) return []
  const slotW = plotW.value / list.length
  const barW = Math.max(3, Math.min(24, slotW * 0.62))
  return list.map((b, i) => {
    const totalH = (b.requests / maxVal.value) * plotH
    const errH = Math.min(totalH, (b.errors / maxVal.value) * plotH)
    const okH = Math.max(0, totalH - errH)
    const slotX = padLeft + i * slotW
    const centerX = slotX + slotW / 2
    return {
      ...b,
      index: i,
      slotX,
      slotW,
      centerX,
      x: centerX - barW / 2,
      width: barW,
      okY: baseLineY - errH - okH,
      okHeight: okH,
      errY: baseLineY - errH,
      errHeight: errH,
      empty: b.requests === 0,
    }
  })
})

const xTicks = computed(() => {
  const bars = chartBars.value
  if (!bars.length) return []
  if (bars.length <= 3) return bars.map((b, idx) => ({ x: b.centerX, label: timeLabel(b.ts), anchor: idx === 0 ? 'start' : idx === bars.length - 1 ? 'end' : 'middle' }))
  const indices = [0, Math.floor((bars.length - 1) / 3), Math.floor(((bars.length - 1) * 2) / 3), bars.length - 1]
  return [...new Set(indices)].map((idx, pos, arr) => ({
    x: pos === 0 ? padLeft : pos === arr.length - 1 ? svgW.value - padRight : bars[idx]!.centerX,
    label: timeLabel(bars[idx]!.ts),
    anchor: pos === 0 ? 'start' : pos === arr.length - 1 ? 'end' : 'middle',
  }))
})

const activeBar = computed(() => (hoverIndex.value != null ? chartBars.value[hoverIndex.value] ?? null : null))
const tooltipStyle = computed(() => {
  if (!activeBar.value) return {}
  const ratio = activeBar.value.centerX / svgW.value
  return ratio > 0.65
    ? { right: `${Math.max(8, svgW.value - activeBar.value.centerX + 12)}px` }
    : { left: `${Math.max(44, activeBar.value.centerX + 12)}px` }
})

const timeLabel = (ts: number) => new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })

const tokenBreakdown = computed(() => {
  const s = props.stats
  const prompt = s?.promptTokens ?? 0
  const completion = s?.completionTokens ?? 0
  const total = Math.max(1, prompt + completion)
  return {
    hasData: Boolean(prompt || completion),
    promptPct: Math.round((prompt / total) * 100),
    completionPct: Math.max(0, 100 - Math.round((prompt / total) * 100)),
  }
})

const filteredGroupRows = computed(() => {
  const rows = props.stats?.[group.value] || []
  const q = groupSearch.value.trim().toLowerCase()
  return q ? rows.filter(r => r.name.toLowerCase().includes(q)) : rows
})

const rateCell = (val: number | null) => {
  if (val == null) return '—'
  const cls = val >= 0.98 ? 'state-on' : val >= 0.9 ? 'text-warning' : 'text-danger'
  return h('span', { class: cls }, rate(val))
}

// 一列一种数据，首列自适应伸缩并固定左侧，数值列紧凑右对齐
const columns = computed<DataTableColumns<GroupSummary>>(() => [
  { title: labels[group.value], key: 'name', minWidth: 168, fixed: 'left', ellipsis: { tooltip: true }, sorter: (a, b) => a.name.localeCompare(b.name, 'zh-CN'), render: r => h('span', { class: 'provider-name' }, r.name) },
  { title: '请求', key: 'requests', width: 88, align: 'right', sorter: (a, b) => a.requests - b.requests, render: r => number(r.requests) },
  { title: '成功率', key: 'successRate', width: 90, align: 'right', sorter: (a, b) => (a.successRate ?? -1) - (b.successRate ?? -1), render: r => rateCell(r.successRate) },
  { title: '客户端断开', key: 'disconnected', width: 102, align: 'right', sorter: (a, b) => (a.disconnected || 0) - (b.disconnected || 0), render: r => number(r.disconnected) },
  { title: '输入 Tokens', key: 'promptTokens', width: 116, align: 'right', sorter: (a, b) => (a.promptTokens ?? -1) - (b.promptTokens ?? -1), render: r => number(r.promptTokens) },
  { title: '输出 Tokens', key: 'completionTokens', width: 116, align: 'right', sorter: (a, b) => (a.completionTokens ?? -1) - (b.completionTokens ?? -1), render: r => number(r.completionTokens) },
  { title: '推理 Tokens', key: 'reasoningTokens', width: 112, align: 'right', render: r => number(r.reasoningTokens) },
  { title: '缓存读取', key: 'cachedTokens', width: 104, align: 'right', render: r => number(r.cachedTokens) },
  { title: '缓存写入', key: 'cacheWriteTokens', width: 104, align: 'right', render: r => number(r.cacheWriteTokens) },
  { title: '总 Tokens', key: 'totalTokens', width: 116, align: 'right', sorter: (a, b) => (a.totalTokens ?? -1) - (b.totalTokens ?? -1), render: r => number(r.totalTokens) },
  { title: '首字延迟', key: 'avgFirstTokenMs', width: 102, align: 'right', sorter: (a, b) => (a.avgFirstTokenMs ?? Infinity) - (b.avgFirstTokenMs ?? Infinity), render: r => duration(r.avgFirstTokenMs) },
  { title: '平均耗时', key: 'avgDurationMs', width: 102, align: 'right', sorter: (a, b) => (a.avgDurationMs ?? Infinity) - (b.avgDurationMs ?? Infinity), render: r => duration(r.avgDurationMs) },
  { title: '费用 (USD)', key: 'cost', width: 114, align: 'right', sorter: (a, b) => (a.cost ?? -1) - (b.cost ?? -1), render: r => money(r.cost) },
  { title: '费用已知', key: 'costSamples', width: 88, align: 'right', render: r => number(r.costSamples) },
])
</script>

<template>
  <div class="usage-studio">
    <div class="table-surface filter-surface">
      <UsageFilters />
    </div>

    <MetricStrip
      label="用量概览"
      :items="[
        {
          label: '请求总量',
          value: number(stats?.requests),
          icon: ChartBar,
          tone: 'accent',
          sub: `失败 ${number(stats?.errors)} · 客户端断开 ${number(stats?.disconnected)}`,
        },
        {
          label: '成功率',
          value: rate(stats?.successRate),
          icon: CircleCheck,
          tone: stats?.successRate == null ? undefined : stats.successRate >= 0.98 ? 'positive' : stats.successRate >= 0.9 ? 'warning' : 'danger',
          sub: '不含客户端主动中断连接',
        },
        {
          label: '总 Tokens',
          value: number(stats?.totalTokens),
          icon: Stack2,
          sub: `累计费用 ${money(stats?.cost)}（已知 ${number(stats?.costSamples)} / ${number(stats?.requests)}）`,
        },
        {
          label: '平均耗时',
          value: duration(stats?.avgDurationMs),
          icon: Clock,
          sub: `P95 ${duration(stats?.p95DurationMs)} · 首字 ${duration(stats?.avgFirstTokenMs)}`,
        },
      ]"
    />

    <section class="table-surface usage-visuals" aria-label="用量趋势与结构拆解">
      <div ref="chartHost" class="trend-plot" @mouseleave="hoverIndex = null">
        <div class="chart-header">
          <div class="chart-title-group">
            <h3>请求吞吐与异常趋势</h3>
            <div class="chart-legend">
              <span><i class="legend-primary" />成功请求</span>
              <span><i class="legend-red" />失败请求</span>
            </div>
          </div>
          <span class="chart-peak">单桶峰值 {{ number(peakRequests) }}</span>
        </div>

        <div class="chart-stage">
          <svg :viewBox="`0 0 ${svgW} ${svgH}`" class="usage-chart" role="img" aria-label="请求量趋势">
            <g v-for="(tick, idx) in yTicks" :key="idx">
              <line :x1="padLeft" :y1="tick.y" :x2="svgW - padRight" :y2="tick.y" class="chart-grid-line" />
              <text v-if="tick.label" :x="padLeft - 8" :y="tick.y + 3.5" text-anchor="end" class="chart-axis-label">{{ tick.label }}</text>
            </g>
            <line :x1="padLeft" :y1="padTop + plotH * 0.25" :x2="svgW - padRight" :y2="padTop + plotH * 0.25" class="chart-grid-line chart-grid-sub" />
            <line :x1="padLeft" :y1="padTop + plotH * 0.75" :x2="svgW - padRight" :y2="padTop + plotH * 0.75" class="chart-grid-line chart-grid-sub" />

            <rect
              v-if="activeBar"
              :x="activeBar.slotX"
              :y="padTop"
              :width="activeBar.slotW"
              :height="plotH"
              class="chart-hover-band"
            />

            <g v-for="bar in chartBars" :key="bar.ts">
              <rect
                v-if="bar.empty"
                :x="bar.x"
                :y="baseLineY - 2"
                :width="bar.width"
                height="2"
                rx="1"
                :class="['chart-zero-stub', { 'stub-active': hoverIndex === bar.index }]"
              />
              <rect
                v-if="bar.okHeight > 0"
                :x="bar.x"
                :y="bar.okY"
                :width="bar.width"
                :height="bar.okHeight"
                rx="2.5"
                :class="['chart-primary', { 'bar-active': hoverIndex === bar.index }]"
              />
              <rect
                v-if="bar.errHeight > 0"
                :x="bar.x"
                :y="bar.errY"
                :width="bar.width"
                :height="bar.errHeight"
                rx="2"
                class="chart-error"
              />
              <rect
                :x="bar.slotX"
                :y="0"
                :width="bar.slotW"
                :height="svgH"
                fill="transparent"
                class="chart-hit-slot"
                @mouseenter="hoverIndex = bar.index"
              />
            </g>

            <text
              v-for="(xt, idx) in xTicks"
              :key="idx"
              :x="xt.x"
              :y="svgH - 6"
              :text-anchor="xt.anchor"
              class="chart-axis-label"
            >
              {{ xt.label }}
            </text>
          </svg>

          <div v-if="activeBar" class="chart-tooltip" :style="tooltipStyle" role="status">
            <div class="tooltip-time">{{ timeLabel(activeBar.ts) }}</div>
            <div class="tooltip-row"><span>总请求</span><strong>{{ number(activeBar.requests) }}</strong></div>
            <div class="tooltip-row"><span>失败数</span><strong :class="{ 'text-danger': activeBar.errors > 0 }">{{ number(activeBar.errors) }}</strong></div>
            <div class="tooltip-row"><span>Tokens</span><strong>{{ number(activeBar.tokens) }}</strong></div>
          </div>
        </div>
      </div>

      <aside class="trend-details" aria-label="Token 与成本构成">
        <h3 class="side-panel-title">Token 与计量构成</h3>

        <div v-if="tokenBreakdown.hasData" class="token-ratio-box">
          <div class="token-ratio-bar" aria-hidden="true">
            <span class="ratio-prompt" :style="{ width: `${tokenBreakdown.promptPct}%` }" />
            <span class="ratio-completion" :style="{ width: `${tokenBreakdown.completionPct}%` }" />
          </div>
          <div class="token-ratio-labels">
            <span>输入 {{ tokenBreakdown.promptPct }}%</span>
            <span>输出 {{ tokenBreakdown.completionPct }}%</span>
          </div>
        </div>

        <div class="secondary-metrics">
          <span>输入 Tokens <b>{{ number(stats?.promptTokens) }}</b></span>
          <span>缓存读取 Tokens <b>{{ number(stats?.cachedTokens) }}</b></span>
          <span>缓存写入 Tokens <b>{{ number(stats?.cacheWriteTokens) }}</b></span>
          <span>输出 Tokens <b>{{ number(stats?.completionTokens) }}</b></span>
          <span>推理 Tokens <b>{{ number(stats?.reasoningTokens) }}</b></span>
          <span>已知总费用 <b>{{ money(stats?.cost) }}</b></span>
        </div>

        <p
          v-if="stats && ((stats.costSamples ?? stats.requests) < stats.requests || (stats.cachedTokensSamples ?? stats.requests) < stats.requests)"
          class="field-note"
        >
          仅汇总上游已返回的用量；未知字段显示 —。缓存读取计入输入、推理计入输出，不重复累加。
        </p>
      </aside>
    </section>

    <DataWorkspace aria-label="用量明细">
      <template #toolbar>
        <div class="table-toolbar">
          <div class="segmented-pills" role="tablist" aria-label="汇总分组维度">
            <button
              v-for="dim in (['providers', 'models', 'keys'] as const)"
              :key="dim"
              type="button"
              role="tab"
              :aria-selected="group === dim"
              :class="['seg-pill', { active: group === dim }]"
              @click="group = dim"
            >
              按{{ labels[dim] }}汇总
            </button>
          </div>
          <div class="toolbar-right-actions">
            <n-input
              v-model:value="groupSearch"
              clearable
              size="small"
              class="group-search-input"
              :placeholder="`搜索${labels[group]}名称…`"
              :input-props="{ autocomplete: 'off', 'aria-label': '搜索汇总项' }"
            >
              <template #prefix><n-icon :component="Search" /></template>
            </n-input>
            <span class="muted">共 {{ number(filteredGroupRows.length) }} 项</span>
          </div>
        </div>
      </template>

      <n-data-table
        :columns="columns"
        :data="filteredGroupRows"
        :loading="loading"
        :bordered="false"
        size="small"
        :scroll-x="1474"
        :pagination="filteredGroupRows.length > 10 ? { pageSize: 10 } : false"
        :row-key="(r: GroupSummary) => r.id"
      >
        <template #empty>
          <n-empty :description="groupSearch ? `无匹配的${labels[group]}数据` : '当前时间范围内暂无调用统计'">
            <template #icon><n-icon :component="ChartBar" /></template>
          </n-empty>
        </template>
      </n-data-table>
    </DataWorkspace>
  </div>
</template>
