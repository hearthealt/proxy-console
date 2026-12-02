<script setup lang="ts">
import { computed, h, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NDataTable, NIcon, NInput, NProgress, NSelect, NTag, useMessage, type DataTableColumns } from 'naive-ui'
import { PlayerPlay, PlayerStop, Refresh, Search } from '@vicons/tabler'
import { getProbes, testModels } from '@/api/models'
import { date, duration } from '@/utils/format'
import { errorLabel } from '@/utils/request-status'
import type { Provider, Probe } from '@/types'

const props = defineProps<{ providers: Provider[] }>(), message = useMessage()
const providerId = ref<string | null>(props.providers.find(p => p.enabled)?.id || props.providers[0]?.id || null)
const results = ref<Probe[]>([]), selected = ref<string[]>([]), busy = ref(false), remoteRunning = ref(false)
const search = ref(''), status = ref('all'), refreshing = ref(false), targets = ref<string[]>([]), runningProvider = ref<string | null>(null)
const previousResults = ref<Record<string, number | undefined>>({})
const provider = computed(() => props.providers.find(p => p.id === providerId.value))
const resultMap = computed(() => new Map(results.value.filter(r => r.providerId === providerId.value).map(r => [r.model, r])))
const rows = computed(() => provider.value?.models.map(m => ({ ...m, result: resultMap.value.get(m.id) })) || [])
const filteredRows = computed(() => rows.value.filter(r => (!search.value || (r.id + ' ' + r.upstream).toLowerCase().includes(search.value.toLowerCase())) && (status.value === 'all' || (status.value === 'untested' ? !r.result : status.value === 'success' ? r.result?.ok === true : r.result?.ok === false))))
const summary = computed(() => ({ success: rows.value.filter(r => r.result?.ok).length, failed: rows.value.filter(r => r.result && !r.result.ok).length, untested: rows.value.filter(r => !r.result).length }))
const finishedCount = computed(() => results.value.filter(r => r.providerId === runningProvider.value && targets.value.includes(r.model) && r.ts !== previousResults.value[r.model]).length)
const progress = computed(() => targets.value.length ? Math.min(100, finishedCount.value / targets.value.length * 100) : 0)
const batchLabel = computed(() => selected.value.length ? `检测所选 (${selected.value.length})` : filteredRows.value.length > 50 ? '检测前 50 个' : '批量检测')
const statusOptions = [{ label: '全部状态', value: 'all' }, { label: '可用', value: 'success' }, { label: '失败', value: 'error' }, { label: '未检测', value: 'untested' }]
let controller: AbortController | undefined, timer: ReturnType<typeof setInterval> | undefined, mounted = true, loadGeneration = 0
watch(() => props.providers, value => { if (!busy.value && !value.some(p => p.id === providerId.value)) providerId.value = value.find(p => p.enabled)?.id || value[0]?.id || null }, { immediate: true })
watch(providerId, () => { selected.value = []; targets.value = [] })
async function load(silent = false) {
  const current = ++loadGeneration
  if (!silent) refreshing.value = true
  try { const result = await getProbes(); if (mounted && current === loadGeneration) { results.value = result.records; remoteRunning.value = result.running } }
  catch (e) { if (!silent && mounted) message.error((e as Error).message) }
  finally { if (!silent) refreshing.value = false }
}
async function test(models: string[]) {
  if (busy.value || remoteRunning.value || !models.length || !provider.value?.enabled) return
  if (models.length > 50) { message.warning('每次最多检测 50 个模型'); return }
  targets.value = [...models]; runningProvider.value = provider.value.id
  previousResults.value = Object.fromEntries(models.map(model => [model, resultMap.value.get(model)?.ts]))
  busy.value = true; controller = new AbortController()
  try {
    await testModels(provider.value.id, models, controller.signal)
    if (mounted) message.success('检测完成')
  } catch (e) { if (mounted) { if (!controller.signal.aborted) message.error((e as Error).message); else message.info('检测已取消') } }
  finally { busy.value = false; if (mounted) await load(true) }
}
type Row = typeof rows.value[number]
const columns = computed<DataTableColumns<Row>>(() => [
  { type: 'selection', disabled: () => busy.value || remoteRunning.value },
  { title: '模型', key: 'id', minWidth: 210, ellipsis: { tooltip: true } },
  { title: '状态', key: 'status', width: 100, render: r => h(NTag, { size: 'small', bordered: false, type: !r.result ? 'default' : r.result.ok ? 'success' : 'error' }, { default: () => !r.result ? '未检测' : r.result.ok ? '可用' : '失败' }) },
  { title: '首字延迟', key: 'first', width: 120, render: r => duration(r.result?.firstTokenMs) },
  { title: '耗时', key: 'duration', width: 120, render: r => duration(r.result?.durationMs) },
  { title: '状态码', key: 'code', width: 90, render: r => r.result?.status ?? '—' },
  { title: '失败原因', key: 'error', width: 180, render: r => errorLabel(r.result?.errorCode || undefined) },
  { title: '检测时间', key: 'ts', width: 180, render: r => date(r.result?.ts) },
  { title: '操作', key: 'actions', width: 85, fixed: 'right', render: r => h(NButton, { size: 'small', quaternary: true, disabled: busy.value || remoteRunning.value || !provider.value?.enabled, onClick: () => test([r.id]) }, { default: () => '检测' }) },
])
onMounted(() => { load(); timer = setInterval(() => { if (!document.hidden || busy.value) load(true) }, 5000) })
onUnmounted(() => { mounted = false; loadGeneration++; controller?.abort(); if (timer) clearInterval(timer) })
</script>

<template>
  <div class="model-tests-page">
    <div class="model-test-toolbar">
      <div class="model-test-filters">
        <n-select v-model:value="providerId" :disabled="busy" filterable :options="providers.map(p => ({ label: p.name, value: p.id }))" placeholder="选择渠道" aria-label="检测渠道" />
        <n-input v-model:value="search" clearable placeholder="搜索模型" :input-props="{ autocomplete: 'off', 'aria-label': '搜索检测模型' }"><template #prefix><n-icon :component="Search" /></template></n-input>
        <n-select v-model:value="status" :options="statusOptions" aria-label="模型检测状态" />
      </div>
      <div class="model-test-actions">
        <n-button quaternary :loading="refreshing" aria-label="刷新检测结果" title="刷新检测结果" @click="load()"><template #icon><n-icon :component="Refresh" /></template></n-button>
        <n-button v-if="busy" secondary type="error" @click="controller?.abort()"><template #icon><n-icon :component="PlayerStop" /></template>取消检测</n-button>
        <n-button v-else type="primary" :disabled="!provider?.enabled || remoteRunning || (!selected.length && !filteredRows.length) || selected.length > 50" @click="test(selected.length ? selected : filteredRows.slice(0, 50).map(r => r.id))"><template #icon><n-icon :component="PlayerPlay" /></template>{{ batchLabel }}</n-button>
      </div>
    </div>
    <div class="table-surface model-test-table">
      <div class="model-test-summary">
        <div class="model-test-counts"><span>模型 <b>{{ rows.length }}</b></span><span class="test-success">可用 <b>{{ summary.success }}</b></span><span class="test-error">失败 <b>{{ summary.failed }}</b></span><span>未检测 <b>{{ summary.untested }}</b></span><span v-if="selected.length">已选 <b>{{ selected.length }}</b></span></div>
        <span v-if="busy" class="test-run-state" role="status">检测中 {{ finishedCount }} / {{ targets.length }}</span>
        <span v-else-if="remoteRunning" class="test-run-state" role="status">已有检测进行中</span>
        <span v-else class="model-test-note">检测消耗上游额度</span>
      </div>
      <n-progress v-if="busy" type="line" :percentage="progress" :show-indicator="false" :height="3" :border-radius="0" :processing="true" />
      <n-data-table :columns="columns" :data="filteredRows" :row-key="(r: Row) => r.id" :checked-row-keys="selected" :scroll-x="1225" :bordered="false" size="small" :pagination="filteredRows.length > 15 ? { pageSize: 15 } : false" @update:checked-row-keys="selected = $event as string[]" />
    </div>
  </div>
</template>

<style scoped>
.model-test-toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; padding: 10px 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 9px; }
.model-test-filters { display: grid; flex: 1; grid-template-columns: minmax(140px, 190px) minmax(140px, 230px) 120px; gap: 8px; min-width: 0; }
.model-test-actions { display: flex; flex-shrink: 0; gap: 6px; margin-left: auto; }
.model-test-table { overflow: hidden; }
.model-test-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 16px; padding: 11px 14px; border-bottom: 1px solid var(--border-subtle); background: #fafbfc; font-size: 12px; color: var(--muted); }
.model-test-counts { display: flex; flex-wrap: wrap; gap: 8px 18px; }
.model-test-counts b { margin-left: 4px; color: #0f172a; font-weight: 600; font-variant-numeric: tabular-nums; }
.model-test-counts .test-success b { color: var(--accent); }
.model-test-counts .test-error b { color: #dc2626; }
.model-test-note, .test-run-state { margin-left: auto; }
.test-run-state { color: var(--accent); font-variant-numeric: tabular-nums; }
@media (max-width: 1100px) {
  .model-test-toolbar { align-items: stretch; flex-wrap: wrap; gap: 10px; }
  .model-test-filters { flex: 1 1 100%; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 120px; }
}
@media (max-width: 650px) {
  .model-test-toolbar { padding: 10px; margin-bottom: 10px; }
  .model-test-filters { grid-template-columns: minmax(0, 1fr) 112px; }
  .model-test-filters > :deep(.n-input) { grid-row: 2; grid-column: 1 / -1; }
  .model-test-actions { width: 100%; justify-content: flex-end; }
  .model-test-summary { padding: 10px 12px; gap: 8px; }
  .model-test-counts { gap: 6px 12px; }
  .model-test-note, .test-run-state { margin-left: 0; }
}
</style>
