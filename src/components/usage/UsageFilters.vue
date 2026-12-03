<script setup lang="ts">
import { computed, ref, useSlots } from 'vue'
import { NBadge, NButton, NDrawer, NDrawerContent, NIcon, NInput, NPopover, NSelect } from 'naive-ui'
import { AdjustmentsHorizontal } from '@vicons/tabler'
import { useConsoleStore } from '@/store/console'
import { useElementWidth } from '@/composables/useElementWidth'
import MoreFilters from './MoreFilters.vue'

const { range, providerFilter, keyFilter, statusFilter, customRange, modelFilter, errorFilter, minDuration, maxDuration, sourceFilter, requestIdFilter, providerOptions, keyOptions } = useConsoleStore()
const slots = useSlots(), bar = ref<HTMLElement | null>(null), moreShow = ref(false)
const width = useElementWidth(bar)
const showProvider = computed(() => width.value >= (slots.actions ? 560 : 420))
const showModel = computed(() => width.value >= (slots.actions ? 820 : 620))
const showStatus = computed(() => Boolean(slots.actions) && width.value >= 680)
const moreCount = computed(() => [keyFilter.value, ...(!showStatus.value ? [statusFilter.value] : []), errorFilter.value, minDuration.value, maxDuration.value, sourceFilter.value, requestIdFilter.value,
  ...(!showProvider.value ? [providerFilter.value] : []), ...(!showModel.value ? [modelFilter.value] : []),
  ...(range.value === 'custom' && customRange.value ? [customRange.value] : []),
].filter(value => value !== null && value !== '').length)
const hasFilters = computed(() => range.value !== '24h' || providerFilter.value !== null || keyFilter.value !== null || statusFilter.value !== null || Boolean(modelFilter.value || errorFilter.value || sourceFilter.value || requestIdFilter.value) || minDuration.value !== null || maxDuration.value !== null)
const rangeOptions = [{ label: '近 24 小时', value: '24h' }, { label: '近 7 天', value: '7d' }, { label: '近 30 天', value: '30d' }, { label: '全部时间', value: 'all' }, { label: '自定义', value: 'custom' }]
const statusOptions = [{ label: '成功', value: 'success' }, { label: '失败', value: 'error' }, { label: '客户端断开', value: 'disconnected' }]
function changeRange(value: string) { range.value = value; if (value === 'custom') moreShow.value = true }
function reset() {
  range.value = '24h'; providerFilter.value = null; keyFilter.value = null; statusFilter.value = null
  modelFilter.value = ''; errorFilter.value = ''; minDuration.value = null; maxDuration.value = null; customRange.value = null
  sourceFilter.value = null; requestIdFilter.value = ''
}
</script>

<template>
  <div ref="bar" class="usage-filter-bar" :class="{ 'filter-bar-small': width < 700 }">
    <div class="usage-filter-controls">
      <n-select :value="range" :options="rangeOptions" class="filter-time" aria-label="时间范围" @update:value="changeRange" />
      <n-select v-if="showProvider" v-model:value="providerFilter" :options="providerOptions" clearable filterable placeholder="全部渠道" aria-label="筛选渠道" />
      <n-input v-if="showModel" v-model:value="modelFilter" clearable placeholder="模型" :input-props="{ autocomplete: 'off', 'aria-label': '筛选模型' }" />
      <n-select v-if="showStatus" v-model:value="statusFilter" :options="statusOptions" clearable placeholder="全部结果" aria-label="筛选结果" />
    </div>
    <template v-if="width < 520">
      <n-badge :value="moreCount" :max="9" :show="moreCount > 0" type="success"><n-button :type="moreCount ? 'primary' : 'default'" :secondary="moreCount > 0" aria-label="更多筛选" :aria-expanded="moreShow" @click="moreShow = true"><template #icon><n-icon :component="AdjustmentsHorizontal" /></template>更多筛选</n-button></n-badge>
      <n-drawer :show="moreShow" placement="bottom" :height="580" :style="{ maxHeight: '88dvh' }" @update:show="moreShow = $event"><n-drawer-content title="更多筛选" closable :native-scrollbar="false">
        <MoreFilters :include-provider="!showProvider" :include-model="!showModel" :include-status="!showStatus" />
        <template #footer><div class="more-filter-actions drawer-filter-actions"><n-button quaternary :disabled="!hasFilters" @click="reset">重置筛选</n-button><n-button type="primary" @click="moreShow = false">完成</n-button></div></template>
      </n-drawer-content></n-drawer>
    </template>
    <n-popover v-else :show="moreShow" trigger="click" placement="bottom" :show-arrow="false" @update:show="moreShow = $event">
      <template #trigger>
        <n-badge :value="moreCount" :max="9" :show="moreCount > 0" type="success">
          <n-button :type="moreCount ? 'primary' : 'default'" :secondary="moreCount > 0" aria-label="更多筛选" :aria-expanded="moreShow"><template #icon><n-icon :component="AdjustmentsHorizontal" /></template>更多筛选</n-button>
        </n-badge>
      </template>
      <div class="usage-more-content">
        <MoreFilters :include-provider="!showProvider" :include-model="!showModel" :include-status="!showStatus" />
        <div class="more-filter-actions"><n-button quaternary :disabled="!hasFilters" @click="reset">重置筛选</n-button><n-button size="small" type="primary" @click="moreShow = false">完成</n-button></div>
      </div>
    </n-popover>
    <div v-if="$slots.actions" class="usage-filter-actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.usage-filter-bar { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 12px 16px; background: var(--surface); }
.usage-filter-controls { flex: 1; display: flex; gap: 8px; min-width: 0; }
.usage-filter-controls > :deep(.n-select), .usage-filter-controls > :deep(.n-input) { flex: 1 1 0; width: 0; min-width: 0; max-width: 220px; }
.usage-filter-controls > :deep(.filter-time) { flex: 0 1 144px; min-width: 92px; }
.usage-filter-actions { flex: 0 0 auto; }
.usage-filter-actions :deep(.row-actions) { gap: 6px; margin: 0; }
.usage-filter-bar :deep(.n-badge) { flex-shrink: 0; }
.usage-more-content { width: min(400px, calc(100vw - 48px)); padding: 2px; }
.more-filter-actions { display: flex; align-items: center; justify-content: space-between; border-top: 1px solid var(--border); padding-top: 12px; margin-top: 14px; }
.drawer-filter-actions { width: 100%; padding: 0; margin: 0; border: 0; }
.filter-bar-small { gap: 6px; }
.filter-bar-small .usage-filter-controls { gap: 6px; }
.filter-bar-small .usage-filter-actions :deep(.filter-action-label) { display: none; }
.filter-bar-small .usage-filter-actions :deep(.n-button .n-button__icon) { margin-right: 0; margin-left: 0; }
.filter-bar-small .usage-filter-actions :deep(.n-button) { padding: 0 8px; }
@media (max-width: 650px) { .usage-filter-bar { padding: 10px; } }
@media (max-width: 370px) { .usage-filter-bar :deep(.n-badge .n-button__icon) { display: none; } }
</style>
