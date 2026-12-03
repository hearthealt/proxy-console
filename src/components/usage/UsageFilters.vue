<script setup lang="ts">
import { computed, ref, useSlots } from 'vue'
import { NBadge, NButton, NDrawer, NDrawerContent, NIcon, NInput, NPopover, NSelect } from 'naive-ui'
import { AdjustmentsHorizontal, RotateClockwise, X } from '@vicons/tabler'
import { useConsoleStore } from '@/store/console'
import { useElementWidth } from '@/composables/useElementWidth'
import { shortDate } from '@/utils/format'
import MoreFilters from './MoreFilters.vue'

const {
  range, providerFilter, keyFilter, statusFilter, customRange,
  modelFilter, errorFilter, minDuration, maxDuration, sourceFilter,
  requestIdFilter, providerOptions, keyOptions,
} = useConsoleStore()

const slots = useSlots()
const bar = ref<HTMLElement | null>(null)
const moreShow = ref(false)
const width = useElementWidth(bar)

const showProvider = computed(() => width.value === 0 || width.value >= (slots.actions ? 560 : 420))
const showModel = computed(() => width.value === 0 || width.value >= (slots.actions ? 800 : 600))
const showStatus = computed(() => Boolean(slots.actions) && (width.value === 0 || width.value >= 680))

const moreCount = computed(() => [
  keyFilter.value,
  ...(!showStatus.value ? [statusFilter.value] : []),
  errorFilter.value,
  minDuration.value,
  maxDuration.value,
  sourceFilter.value,
  requestIdFilter.value,
  ...(!showProvider.value ? [providerFilter.value] : []),
  ...(!showModel.value ? [modelFilter.value] : []),
  ...(range.value === 'custom' && customRange.value ? [customRange.value] : []),
].filter(value => value !== null && value !== '').length)

const hasFilters = computed(() => (
  range.value !== '24h'
  || providerFilter.value !== null
  || keyFilter.value !== null
  || statusFilter.value !== null
  || Boolean(modelFilter.value || errorFilter.value || sourceFilter.value || requestIdFilter.value)
  || minDuration.value !== null
  || maxDuration.value !== null
))

const rangeOptions = [
  { label: '近 24 小时', value: '24h' },
  { label: '近 7 天', value: '7d' },
  { label: '近 30 天', value: '30d' },
  { label: '全部时间', value: 'all' },
  { label: '自定义', value: 'custom' },
]
const statusOptions = [
  { label: '成功', value: 'success' },
  { label: '失败', value: 'error' },
  { label: '客户端断开', value: 'disconnected' },
]
const sourceLabels: Record<string, string> = {
  client: '客户端',
  playground: '在线调试',
  probe: '模型检测',
}

interface FilterChip {
  id: string
  label: string
  clear: () => void
}

const activeChips = computed<FilterChip[]>(() => {
  const chips: FilterChip[] = []
  if (!showProvider.value && providerFilter.value) {
    const name = providerOptions.value.find(o => o.value === providerFilter.value)?.label || providerFilter.value
    chips.push({ id: 'provider', label: `渠道: ${name}`, clear: () => { providerFilter.value = null } })
  }
  if (!showModel.value && modelFilter.value) {
    chips.push({ id: 'model', label: `模型: ${modelFilter.value}`, clear: () => { modelFilter.value = '' } })
  }
  if (!showStatus.value && statusFilter.value) {
    const label = statusOptions.find(o => o.value === statusFilter.value)?.label || statusFilter.value
    chips.push({ id: 'status', label: `结果: ${label}`, clear: () => { statusFilter.value = null } })
  }
  if (keyFilter.value) {
    const name = keyOptions.value.find(o => o.value === keyFilter.value)?.label || keyFilter.value
    chips.push({ id: 'key', label: `密钥: ${name}`, clear: () => { keyFilter.value = null } })
  }
  if (sourceFilter.value) {
    chips.push({ id: 'source', label: `来源: ${sourceLabels[sourceFilter.value] || sourceFilter.value}`, clear: () => { sourceFilter.value = null } })
  }
  if (requestIdFilter.value) {
    chips.push({ id: 'reqId', label: `请求 ID: ${requestIdFilter.value}`, clear: () => { requestIdFilter.value = '' } })
  }
  if (errorFilter.value) {
    chips.push({ id: 'err', label: `错误码: ${errorFilter.value}`, clear: () => { errorFilter.value = '' } })
  }
  if (minDuration.value != null) {
    chips.push({ id: 'minDur', label: `耗时 ≥ ${minDuration.value} ms`, clear: () => { minDuration.value = null } })
  }
  if (maxDuration.value != null) {
    chips.push({ id: 'maxDur', label: `耗时 ≤ ${maxDuration.value} ms`, clear: () => { maxDuration.value = null } })
  }
  if (range.value === 'custom' && customRange.value) {
    chips.push({
      id: 'customRange',
      label: `区间: ${shortDate(customRange.value[0])} ~ ${shortDate(customRange.value[1])}`,
      clear: () => { customRange.value = null; range.value = '24h' },
    })
  }
  return chips
})

function changeRange(value: string) {
  range.value = value
  if (value === 'custom') moreShow.value = true
}

function reset() {
  range.value = '24h'
  providerFilter.value = null
  keyFilter.value = null
  statusFilter.value = null
  modelFilter.value = ''
  errorFilter.value = ''
  minDuration.value = null
  maxDuration.value = null
  customRange.value = null
  sourceFilter.value = null
  requestIdFilter.value = ''
}
</script>

<template>
  <div class="usage-filter-shell">
    <div ref="bar" class="usage-filter-bar" :class="{ 'filter-bar-small': width > 0 && width < 700 }">
      <div class="usage-filter-controls">
        <n-select :value="range" :options="rangeOptions" class="filter-time" aria-label="时间范围" @update:value="changeRange" />
        <n-select v-if="showProvider" v-model:value="providerFilter" :options="providerOptions" clearable filterable placeholder="全部渠道" aria-label="筛选渠道" />
        <n-input v-if="showModel" v-model:value="modelFilter" clearable placeholder="过滤模型 ID…" :input-props="{ autocomplete: 'off', 'aria-label': '筛选模型' }" />
        <n-select v-if="showStatus" v-model:value="statusFilter" :options="statusOptions" clearable placeholder="全部结果" aria-label="筛选结果" />
      </div>

      <div class="usage-filter-right">
        <n-button v-if="hasFilters && (width === 0 || width >= 640)" quaternary size="small" title="恢复默认筛选条件" @click="reset">
          <template #icon><n-icon :component="RotateClockwise" /></template>重置
        </n-button>

        <template v-if="width > 0 && width < 520">
          <n-badge :value="moreCount" :max="9" :show="moreCount > 0" type="info">
            <n-button :type="moreCount ? 'primary' : 'default'" :secondary="moreCount > 0" aria-label="更多筛选" :aria-expanded="moreShow" @click="moreShow = true">
              <template #icon><n-icon :component="AdjustmentsHorizontal" /></template>更多筛选
            </n-button>
          </n-badge>
          <n-drawer :show="moreShow" placement="bottom" :height="580" :style="{ maxHeight: '88dvh' }" @update:show="moreShow = $event">
            <n-drawer-content title="更多筛选" closable :native-scrollbar="false">
              <MoreFilters :include-provider="!showProvider" :include-model="!showModel" :include-status="!showStatus" />
              <template #footer>
                <div class="more-filter-actions drawer-filter-actions">
                  <n-button quaternary :disabled="!hasFilters" @click="reset">重置筛选</n-button>
                  <n-button type="primary" @click="moreShow = false">完成</n-button>
                </div>
              </template>
            </n-drawer-content>
          </n-drawer>
        </template>

        <n-popover v-else :show="moreShow" trigger="click" placement="bottom-end" :show-arrow="false" @update:show="moreShow = $event">
          <template #trigger>
            <n-badge :value="moreCount" :max="9" :show="moreCount > 0" type="info">
              <n-button :type="moreCount ? 'primary' : 'default'" :secondary="moreCount > 0" aria-label="更多筛选" :aria-expanded="moreShow">
                <template #icon><n-icon :component="AdjustmentsHorizontal" /></template>更多筛选
              </n-button>
            </n-badge>
          </template>
          <div class="usage-more-content">
            <MoreFilters :include-provider="!showProvider" :include-model="!showModel" :include-status="!showStatus" />
            <div class="more-filter-actions">
              <n-button quaternary :disabled="!hasFilters" @click="reset">重置筛选</n-button>
              <n-button size="small" type="primary" @click="moreShow = false">完成</n-button>
            </div>
          </div>
        </n-popover>

        <div v-if="$slots.actions" class="usage-filter-actions"><slot name="actions" /></div>
      </div>
    </div>

    <!-- 隐藏筛选条件激活时的可视化快拆胶囊条 -->
    <div v-if="activeChips.length" class="active-filter-strip" aria-label="已生效的高级筛选">
      <span class="muted">已筛选：</span>
      <button
        v-for="chip in activeChips"
        :key="chip.id"
        type="button"
        class="filter-chip"
        :title="`移除筛选 ${chip.label}`"
        @click="chip.clear()"
      >
        <span>{{ chip.label }}</span>
        <n-icon :component="X" :size="12" />
      </button>
    </div>
  </div>
</template>
