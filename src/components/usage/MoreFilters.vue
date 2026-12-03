<script setup lang="ts">
import { NDatePicker, NInput, NInputNumber, NSelect } from 'naive-ui'
import { useConsoleStore } from '@/store/console'

defineProps<{ includeProvider: boolean; includeModel: boolean; includeStatus: boolean }>()
const { range, providerFilter, keyFilter, statusFilter, customRange, modelFilter, errorFilter, minDuration, maxDuration, sourceFilter, requestIdFilter, providerOptions, keyOptions } = useConsoleStore()
const statusOptions = [{ label: '成功', value: 'success' }, { label: '失败', value: 'error' }, { label: '客户端断开', value: 'disconnected' }]
</script>

<template>
  <div class="more-filter-fields">
    <label v-if="includeProvider">渠道<n-select v-model:value="providerFilter" :options="providerOptions" clearable filterable placeholder="全部渠道" aria-label="筛选渠道" /></label>
    <label v-if="includeModel">模型<n-input v-model:value="modelFilter" clearable placeholder="模型 ID" :input-props="{ autocomplete: 'off', 'aria-label': '筛选模型' }" /></label>
    <label>密钥<n-select v-model:value="keyFilter" :options="keyOptions" clearable filterable placeholder="全部密钥" aria-label="筛选密钥" /></label>
    <label v-if="includeStatus">结果<n-select v-model:value="statusFilter" :options="statusOptions" clearable placeholder="全部结果" aria-label="筛选结果" /></label>
    <label class="more-filter-span">来源<n-select v-model:value="sourceFilter" :options="[{ label: '客户端', value: 'client' }, { label: '在线调试', value: 'playground' }, { label: '模型检测', value: 'probe' }]" clearable placeholder="全部来源" aria-label="筛选请求来源" /></label>
    <label class="more-filter-span">请求 ID<n-input v-model:value="requestIdFilter" clearable :maxlength="100" placeholder="完整请求 ID" :input-props="{ autocomplete: 'off', 'aria-label': '筛选请求 ID' }" /></label>
    <label class="more-filter-span">错误码<n-input v-model:value="errorFilter" clearable placeholder="如 upstream_timeout" :input-props="{ autocomplete: 'off', 'aria-label': '筛选错误码' }" /></label>
    <label>最短耗时（ms）<n-input-number v-model:value="minDuration" clearable :min="0" :show-button="false" :input-props="{ autocomplete: 'off', 'aria-label': '最短耗时' }" /></label>
    <label>最长耗时（ms）<n-input-number v-model:value="maxDuration" clearable :min="0" :show-button="false" :input-props="{ autocomplete: 'off', 'aria-label': '最长耗时' }" /></label>
    <label v-if="range === 'custom'" class="more-filter-span">时间范围<n-date-picker v-model:value="customRange" type="datetimerange" clearable aria-label="自定义时间" /></label>
  </div>
</template>

<style scoped>
.more-filter-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.more-filter-fields label { display: grid; min-width: 0; gap: 6px; color: var(--muted); font-size: 12px; }
.more-filter-fields :deep(.n-input-number), .more-filter-fields :deep(.n-date-picker) { width: 100%; }
.more-filter-span { grid-column: 1 / -1; }
@media (max-width: 370px) { .more-filter-fields { gap: 10px 8px; } }
</style>
