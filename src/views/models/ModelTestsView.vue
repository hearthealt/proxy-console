<script setup lang="ts">
import { computed, h, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NEmpty, NIcon, NInput, NProgress, NSelect, NTag, useMessage, type DataTableColumns } from 'naive-ui'
import { Activity, Box, CircleCheck, AlertTriangle, Flask, PlayerPlay, PlayerStop, Refresh, RotateClockwise, Search } from '@vicons/tabler'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import AdaptiveDataTable from '@/components/ui/AdaptiveDataTable.vue'
import { getProbes, testModels } from '@/api/models'
import { date, shortDate, duration, number } from '@/utils/format'
import { errorLabel } from '@/utils/request-status'
import type { Provider, Probe } from '@/types'

const props = defineProps<{ providers: Provider[] }>()
const message = useMessage()

const providerId = ref<string | null>(props.providers.find(p => p.enabled)?.id || props.providers[0]?.id || null)
const results = ref<Probe[]>([])
const selected = ref<string[]>([])
const busy = ref(false)
const remoteRunning = ref(false)
const search = ref('')
const status = ref('all')
const refreshing = ref(false)
const targets = ref<string[]>([])
const runningProvider = ref<string | null>(null)
const previousResults = ref<Record<string, number | undefined>>({})

const provider = computed(() => props.providers.find(p => p.id === providerId.value))
const resultMap = computed(() => new Map(results.value.filter(r => r.providerId === providerId.value).map(r => [r.model, r])))
const rows = computed(() => provider.value?.models.map(m => ({ ...m, result: resultMap.value.get(m.id) })) || [])

const filteredRows = computed(() => rows.value.filter(r => (
  (!search.value.trim() || `${r.id} ${r.upstream}`.toLowerCase().includes(search.value.trim().toLowerCase())) &&
  (status.value === 'all' || (status.value === 'untested' ? !r.result : status.value === 'success' ? r.result?.ok === true : r.result?.ok === false))
)))

const summary = computed(() => ({
  success: rows.value.filter(r => r.result?.ok).length,
  failed: rows.value.filter(r => r.result && !r.result.ok).length,
  untested: rows.value.filter(r => !r.result).length,
}))

const finishedCount = computed(() => (
  results.value.filter(r => r.providerId === runningProvider.value && targets.value.includes(r.model) && r.ts !== previousResults.value[r.model]).length
))
const progress = computed(() => targets.value.length ? Math.min(100, (finishedCount.value / targets.value.length) * 100) : 0)
const batchLabel = computed(() => selected.value.length ? `检测所选 (${selected.value.length})` : filteredRows.value.length > 50 ? '检测前 50 个' : '批量检测')

const statusOptions = [
  { label: '全部状态', value: 'all' },
  { label: '可用', value: 'success' },
  { label: '失败', value: 'error' },
  { label: '未检测', value: 'untested' },
]

let controller: AbortController | undefined
let timer: ReturnType<typeof setInterval> | undefined
let mounted = true
let loadGeneration = 0

watch(() => props.providers, value => {
  if (!busy.value && !value.some(p => p.id === providerId.value)) {
    providerId.value = value.find(p => p.enabled)?.id || value[0]?.id || null
  }
}, { immediate: true })

watch(providerId, () => { selected.value = []; targets.value = [] })

async function load(silent = false) {
  const current = ++loadGeneration
  if (!silent) refreshing.value = true
  try {
    const result = await getProbes()
    if (mounted && current === loadGeneration) {
      results.value = result.records
      remoteRunning.value = result.running
    }
  } catch (e) {
    if (!silent && mounted) message.error((e as Error).message)
  } finally {
    if (!silent) refreshing.value = false
  }
}

async function test(models: string[]) {
  if (busy.value || remoteRunning.value || !models.length || !provider.value?.enabled) return
  if (models.length > 50) { message.warning('每次最多检测 50 个模型'); return }
  targets.value = [...models]
  runningProvider.value = provider.value.id
  previousResults.value = Object.fromEntries(models.map(model => [model, resultMap.value.get(model)?.ts]))
  busy.value = true
  controller = new AbortController()
  try {
    await testModels(provider.value.id, models, controller.signal)
    if (mounted) message.success('检测完成')
  } catch (e) {
    if (mounted) {
      if (!controller.signal.aborted) message.error((e as Error).message)
      else message.info('检测已取消')
    }
  } finally {
    busy.value = false
    if (mounted) await load(true)
  }
}

type Row = typeof rows.value[number]

// 一列一种数据：对外模型 ID 与上游模型名独立成列并自适应宽度，延迟/状态码紧凑右对齐
const columns = computed<DataTableColumns<Row>>(() => [
  { type: 'selection', width: 44, disabled: () => busy.value || remoteRunning.value },
  { title: '模型 ID', key: 'id', minWidth: 180, ellipsis: { tooltip: true }, sorter: (a, b) => a.id.localeCompare(b.id), render: r => h('code', { class: 'model-inline-code' }, r.id) },
  { title: '上游模型', key: 'upstream', minWidth: 180, ellipsis: { tooltip: true }, render: r => r.upstream || '—' },
  {
    title: '状态',
    key: 'status',
    width: 86,
    render: r => h(
      NTag,
      { size: 'small', bordered: false, type: !r.result ? 'default' : r.result.ok ? 'success' : 'error' },
      { default: () => !r.result ? '未检测' : r.result.ok ? '可用' : '失败' },
    ),
  },
  { title: '状态码', key: 'code', width: 84, align: 'right', sorter: (a, b) => (a.result?.status ?? 999) - (b.result?.status ?? 999), render: r => r.result?.status ?? '—' },
  { title: '首字延迟', key: 'first', width: 104, align: 'right', sorter: (a, b) => (a.result?.firstTokenMs ?? Infinity) - (b.result?.firstTokenMs ?? Infinity), render: r => duration(r.result?.firstTokenMs) },
  { title: '总耗时', key: 'duration', width: 104, align: 'right', sorter: (a, b) => (a.result?.durationMs ?? Infinity) - (b.result?.durationMs ?? Infinity), render: r => duration(r.result?.durationMs) },
  { title: '失败原因', key: 'error', minWidth: 140, ellipsis: { tooltip: true }, render: r => errorLabel(r.result?.errorCode, r.result?.status) },
  { title: '检测时间', key: 'ts', width: 144, sorter: (a, b) => (a.result?.ts ?? 0) - (b.result?.ts ?? 0), render: r => h('span', { title: date(r.result?.ts) }, shortDate(r.result?.ts)) },
  {
    title: '操作',
    key: 'actions',
    width: 84,
    fixed: 'right',
    align: 'right',
    render: r => h(
      NButton,
      { size: 'small', quaternary: true, disabled: busy.value || remoteRunning.value || !provider.value?.enabled, onClick: () => test([r.id]) },
      { default: () => '检测' },
    ),
  },
])

onMounted(() => {
  void load()
  timer = setInterval(() => { if (!document.hidden || busy.value) void load(true) }, 5000)
})
onUnmounted(() => {
  mounted = false
  loadGeneration++
  controller?.abort()
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div class="view-stack model-tests-page">
    <nav v-if="providers.length" class="probe-channel-strip" aria-label="选择待检测渠道">
      <button
        v-for="p in providers"
        :key="p.id"
        type="button"
        :disabled="busy"
        :class="['probe-channel-pill', { active: providerId === p.id, disabled: !p.enabled }]"
        @click="providerId = p.id"
      >
        <i :class="['pill-dot', { on: p.enabled }]" aria-hidden="true" />
        <span class="pill-name">{{ p.name }}</span>
        <span class="pill-count">{{ p.models.length }}</span>
      </button>
    </nav>

    <DataWorkspace aria-label="模型检测">
      <template #summary>
        <MetricStrip
          label="检测结果汇总"
          :items="[
            { label: '当前渠道模型', value: number(rows.length), icon: Box, sub: provider ? (provider.enabled ? `当前渠道：${provider.name}` : `${provider.name}（已停用，启用后可检测）`) : '请先添加渠道' },
            { label: '检测可用', value: number(summary.success), icon: CircleCheck, tone: summary.success ? 'positive' : undefined },
            { label: '检测失败', value: number(summary.failed), icon: AlertTriangle, tone: summary.failed ? 'warning' : undefined },
            { label: '待检测', value: number(summary.untested), icon: Activity },
          ]"
        />
      </template>

      <template #toolbar>
        <div class="content-toolbar model-test-toolbar">
          <div class="toolbar-controls model-test-filters">
            <n-select
              v-model:value="providerId"
              :disabled="busy"
              filterable
              class="test-provider-select"
              :options="providers.map(p => ({ label: p.name, value: p.id }))"
              placeholder="选择渠道"
              aria-label="检测渠道"
            />
            <n-select v-model:value="status" class="compact-select" :options="statusOptions" aria-label="模型检测状态" />
            <n-input
              v-model:value="search"
              clearable
              class="search-input"
              placeholder="搜索模型 ID 或上游名称…"
              :input-props="{ autocomplete: 'off', 'aria-label': '搜索检测模型' }"
            >
              <template #prefix><n-icon :component="Search" /></template>
            </n-input>
            <n-button v-if="search.trim() || status !== 'all'" quaternary size="small" @click="search = ''; status = 'all'">
              <template #icon><n-icon :component="RotateClockwise" /></template>重置
            </n-button>
          </div>
          <div class="model-test-actions">
            <span v-if="busy" class="test-run-state" role="status">检测中 {{ finishedCount }} / {{ targets.length }}</span>
            <span v-else-if="remoteRunning" class="test-run-state" role="status">已有检测进行中</span>
            <n-button quaternary :loading="refreshing" aria-label="刷新检测结果" title="刷新检测结果" @click="load()">
              <template #icon><n-icon :component="Refresh" /></template>
            </n-button>
            <n-button v-if="busy" secondary type="error" @click="controller?.abort()">
              <template #icon><n-icon :component="PlayerStop" /></template>取消检测
            </n-button>
            <n-button
              v-else
              type="primary"
              :disabled="!provider?.enabled || remoteRunning || (!selected.length && !filteredRows.length) || selected.length > 50"
              title="发起真实上游探测请求（消耗少量额度）"
              @click="test(selected.length ? selected : filteredRows.slice(0, 50).map(r => r.id))"
            >
              <template #icon><n-icon :component="PlayerPlay" /></template>{{ batchLabel }}
            </n-button>
          </div>
        </div>
        <n-progress v-if="busy" type="line" :percentage="progress" :show-indicator="false" :height="3" :border-radius="0" :processing="true" />
      </template>

      <AdaptiveDataTable
        class="model-tests-table"
        :columns="columns"
        :data="filteredRows"
        :row-key="(r: Row) => r.id"
        :checked-row-keys="selected"
        :bordered="false"
        size="small"
        :pagination="filteredRows.length > 15 ? { pageSize: 15 } : false"
        @update:checked-row-keys="selected = $event as string[]"
      >
        <template #empty>
          <n-empty :description="rows.length ? '无匹配的模型' : '当前渠道暂无已配置模型'">
            <template #icon><n-icon :component="Flask" /></template>
          </n-empty>
        </template>
      </AdaptiveDataTable>

      <template #footer>
        <span>共 {{ number(filteredRows.length) }} 个模型</span>
        <span v-if="selected.length">已勾选 {{ number(selected.length) }} 个</span>
      </template>
    </DataWorkspace>
  </div>
</template>
