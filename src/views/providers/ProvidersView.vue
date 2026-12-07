<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import {
  NButton, NIcon, NInput, NSelect, NSwitch, NTag,
  NEmpty, NSpin, NPagination, NPopover, type DataTableBaseColumn,
} from 'naive-ui'
import {
  Plus, Pencil, Search, ArrowUpRight, ArrowsShuffle, Box, Activity,
  Copy, LayoutGrid, Table, Bolt, Clock, Route, RotateClockwise, Refresh,
} from '@vicons/tabler'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import AdaptiveDataTable from '@/components/ui/AdaptiveDataTable.vue'
import ProviderAttentionReasons from '@/components/providers/ProviderAttentionReasons.vue'
import ProviderDisableConfirm from '@/components/providers/ProviderDisableConfirm.vue'
import RoutePreview from '@/components/providers/RoutePreview.vue'
import { updateProvider, deleteProvider, resetProvider } from '@/api/providers'
import { date, shortDate, number } from '@/utils/format'
import { cloudflarePlanLabel, cloudflareQuotaSource, codingPlanUsageUrl } from '@/utils/provider-quota'
import { isProviderCooling, providerAttention, type ProviderAttention } from '@/utils/provider-operations'
import { useConsoleStore } from '@/store/console'
import { preference } from '@/store/preferences'
import { useTableActions } from '@/composables/useTableActions'
import { useElementWidth } from '@/composables/useElementWidth'
import type { Provider } from '@/types'

const emit = defineEmits<{ edit: [Provider | null]; navigate: [string] }>()
const { data, now, loading, pending, inspectQuota } = useConsoleStore()
const { run, copyText, actionButton, deleteButton } = useTableActions()

const search = ref('')
const previewShow = ref(false)
const disableProviderId = ref<string | null>(null)
const channelState = preference<'all' | 'enabled' | 'disabled' | 'attention'>('channelState', 'all')
const channelType = preference<string | null>('channelType', null)
const viewMode = preference<'grid' | 'table'>('providerView', 'table')

const attentionMode = computed(() => channelState.value === 'attention')
const attention = computed(() => {
  const reasonsById = new Map<string, ProviderAttention[]>()
  for (const p of data.value.providers) {
    const reasons = providerAttention(p, now.value)
    if (reasons.length) reasonsById.set(p.id, reasons)
  }
  return reasonsById
})
const stateOptions = computed(() => [
  { label: '全部状态', value: 'all' },
  { label: `待处理 (${number(attention.value.size)})`, value: 'attention' },
  { label: '启用', value: 'enabled' },
  { label: '停用', value: 'disabled' },
])
const typeOptions = computed(() => data.value.types.map(t => ({ label: t.label, value: t.type })))
const typeLabel = (type: string) => typeOptions.value.find(t => t.value === type)?.label ?? type

const upstreamHost = (urlStr?: string) => {
  if (!urlStr) return ''
  try { return new URL(urlStr).host } catch { return '' }
}

const layout = ref<HTMLElement | null>(null)
const width = useElementWidth(layout)
const compact = computed(() => width.value > 0 && width.value < 700)
const page = ref(1)
const pageSize = 12

const isCooling = (p: Provider) => isProviderCooling(p, now.value)
const coolingSeconds = (p: Provider) => p.health?.openUntil ? Math.max(1, Math.ceil((p.health.openUntil - now.value) / 1000)) : 0

const enabledCount = computed(() => data.value.providers.filter(p => p.enabled).length)
const totalModels = computed(() => new Set(data.value.providers.filter(p => p.enabled).flatMap(p => p.models.map(m => m.id))).size)
const coolingCount = computed(() => data.value.providers.filter(isCooling).length)

const channelSegments = computed(() => {
  const list = data.value.providers
  if (!list.length) return undefined
  return [
    { label: '运行正常', value: list.filter(p => p.enabled && !isCooling(p) && !p.health?.failures).length, tone: 'positive' as const },
    { label: '偶发失败', value: list.filter(p => p.enabled && !isCooling(p) && Boolean(p.health?.failures)).length, tone: 'warning' as const },
    { label: '熔断冷却', value: list.filter(p => p.enabled && isCooling(p)).length, tone: 'danger' as const },
    { label: '已停用', value: list.filter(p => !p.enabled).length, tone: 'muted' as const },
  ]
})

const filteredProviders = computed(() => {
  const query = search.value.trim().toLowerCase()
  const state = channelState.value
  return data.value.providers.filter(p => (
    (!query || `${p.name} ${p.slug} ${typeLabel(p.type)}`.toLowerCase().includes(query)) &&
    (!channelType.value || p.type === channelType.value) &&
    (state === 'all' || (state === 'attention' ? attention.value.has(p.id) : p.enabled === (state === 'enabled')))
  ))
})
const emptyDescription = computed(() => !data.value.providers.length ? '暂无渠道'
  : attentionMode.value && !attention.value.size ? '暂无待处理渠道'
  : '无匹配渠道')

const pageCount = computed(() => Math.max(1, Math.ceil(filteredProviders.value.length / pageSize)))
const visibleProviders = computed(() => filteredProviders.value.slice((page.value - 1) * pageSize, page.value * pageSize))

watch([search, channelType, channelState], () => { page.value = 1 })
watch(pageCount, count => { if (page.value > count) page.value = count })

const hasActiveFilters = computed(() => Boolean(search.value.trim() || channelType.value || channelState.value !== 'all'))
function clearFilters() {
  search.value = ''
  channelState.value = 'all'
  channelType.value = null
}

async function resetAllCooling() {
  const targets = data.value.providers.filter(isCooling)
  for (const p of targets) {
    await run(p.id, () => resetProvider(p.id), targets.length === 1 ? '冷却已解除' : undefined)
  }
}

const nameCell = ({ row }: { row: Provider }) => h('span', { class: 'provider-name', title: row.name }, row.name)

const typeCell = ({ row }: { row: Provider }) => h(
  NTag,
  { size: 'small', bordered: false, type: row.type === 'workbuddy' ? 'info' : 'default' },
  { default: () => typeLabel(row.type) },
)

function changeChannelState(row: Provider, enabled: boolean) {
  if (pending.value.has(row.id) || disableProviderId.value || enabled === row.enabled) return
  if (enabled) void run(row.id, () => updateProvider(row.id, { enabled: true }))
  else disableProviderId.value = row.id
}

function confirmDisable(id: string) {
  if (disableProviderId.value !== id) return
  disableProviderId.value = null
  return run(id, () => updateProvider(id, { enabled: false }), '渠道已停用')
}

const attentionCell = ({ row }: { row: Provider }) => h(ProviderAttentionReasons, { providerName: row.name, reasons: attention.value.get(row.id) ?? [] })
const stateCell = ({ row }: { row: Provider }) => h('div', { class: 'channel-state' }, [
  h(NSwitch, {
    size: 'small',
    value: row.enabled,
    loading: pending.value.has(row.id),
    disabled: pending.value.has(row.id),
    'aria-label': `启用 ${row.name}`,
    onUpdateValue: enabled => changeChannelState(row, enabled),
  }),
  h('span', { class: row.enabled ? 'state-on' : 'muted' }, row.enabled ? '启用' : '停用'),
])

const endpointCell = ({ row }: { row: Provider }) => {
  const path = '/p/' + (row.slug || row.id) + '/v1'
  const full = window.location.origin + path
  return h(
    'button',
    { class: 'endpoint', type: 'button', title: full, onClick: () => copyText(full), 'aria-label': `复制代理入口 ${full}` },
    [h('code', path), h(NIcon, { component: Copy, size: 13 })],
  )
}

const modelsCell = ({ row }: { row: Provider }) => {
  if (!row.models.length) return h('span', { class: 'muted' }, '0')
  return h(
    NPopover,
    { trigger: 'hover', placement: 'bottom', style: { maxWidth: '340px' } },
    {
      trigger: () => h('button', { type: 'button', class: 'model-count-pill', 'aria-label': `查看 ${row.name} 的 ${row.models.length} 个模型` }, [
        h('span', number(row.models.length)),
      ]),
      default: () => h('div', { class: 'model-preview-popover' }, [
        h('div', { class: 'model-preview-head' }, `已映射模型 (${row.models.length})`),
        h('div', { class: 'model-preview-tags' }, row.models.slice(0, 18).map(m => h('code', { key: m.id, class: 'model-chip' }, m.id))),
        row.models.length > 18 ? h('div', { class: 'muted model-preview-more' }, `还有 ${row.models.length - 18} 个模型…`) : null,
      ]),
    },
  )
}

const healthCell = ({ row }: { row: Provider }) => isCooling(row)
  ? h(
    NButton,
    {
      size: 'tiny',
      secondary: true,
      type: 'warning',
      disabled: pending.value.has(row.id),
      onClick: () => run(row.id, () => resetProvider(row.id), '冷却已解除'),
    },
    { default: () => `冷却 ${coolingSeconds(row)}s · 重置` },
  )
  : h(
    NTag,
    { size: 'small', bordered: false, type: row.health?.failures ? 'warning' : 'success' },
    { default: () => row.health?.failures ? `失败 ${row.health.failures}` : '正常' },
  )

const quotaCell = ({ row, table }: { row: Provider; table?: boolean }) => {
  const q = row.quota
  if (!q) return h('span', { class: 'muted' }, '—')
  const popover = { trigger: 'click', placement: 'bottom', style: { maxWidth: 'min(320px, calc(100vw - 24px))' } } as const
  const detailRow = (label: string, value: string) => h('div', { class: 'pq-row' }, [h('span', label), h('b', value)])
  const checkButton = (label: string, success: string) => h(NButton, {
    size: 'tiny', secondary: true, type: 'primary', block: true,
    loading: pending.value.has(row.id),
    disabled: !row.apiKeySet || pending.value.has(row.id),
    onClick: () => run(row.id, () => inspectQuota(row.id), success),
  }, { default: () => label, icon: () => h(NIcon, { component: Refresh }) })

  if (q.kind === 'cloudflare') {
    const estimated = q.source === 'local'
    const prefix = q.plan === 'paid' ? 'Paid · ' : ''
    const label = table
      ? (estimated ? '≈ ' : '') + number(q.remainingNeurons)
      : q.exhausted ? (estimated ? '估算耗尽' : '免费余量耗尽') : prefix + (estimated ? '估余 ' : '余 ') + number(q.remainingNeurons)
    const toneClass = q.exhausted ? 'quota-pill-danger' : q.remainingNeurons < 2000 || q.plan === 'paid' ? 'quota-pill-warn' : ''
    return h(NPopover, popover, {
      trigger: () => h('button', { type: 'button', class: ['quota-pill-btn', toneClass], 'aria-label': row.name + ' 套餐与余量：' + label }, label),
      default: () => h('div', { class: 'provider-quota-popover' }, [
        h('div', { class: 'pq-head' }, [h('strong', cloudflarePlanLabel(q.plan)), h('span', { class: 'muted' }, cloudflareQuotaSource(q.source))]),
        detailRow(estimated ? '本站估算免费余量' : '免费余量参考', number(q.remainingNeurons) + ' / ' + number(q.freeLimit) + ' N'),
        detailRow(estimated ? '本站估算用量' : '用量参考', number(q.usedNeurons) + ' N'),
        detailRow('今日本站请求', number(q.requestsToday)),
        detailRow('免费额度保护', q.freeQuotaOnly ? '开启 · ' + number(Math.min(q.freeLimit, q.dailyLimit)) + ' N' : '未开启'),
        detailRow('重置 · 00:00 UTC', shortDate(q.resetAt)),
        detailRow('最近检测', q.checkedAt ? date(q.checkedAt) : '未检测'),
        checkButton('检测套餐与余量', 'Cloudflare 检测完成'),
      ]),
    })
  }

  const label = (table ? '≈ ' : '5h 估用 ') + number(q.used5h)
  return h(NPopover, popover, {
    trigger: () => h('button', { type: 'button', class: ['quota-pill-btn', q.rateLimitedAt ? 'quota-pill-warn' : ''], 'aria-label': row.name + ' Coding Plan：' + label }, label),
    default: () => h('div', { class: 'provider-quota-popover' }, [
      h('div', { class: 'pq-head' }, [h('strong', q.tier ? '手选 ' + q.tierLabel : '未指定档位'), h('span', { class: 'muted' }, '本站估算')]),
      detailRow('上游套餐与余量', '未获取'),
      detailRow('近 5 小时估用', number(q.used5h) + ' 积分'),
      ...(q.limit5h != null ? [detailRow('5 小时本站参考余量', number(q.remaining5h) + ' / ' + number(q.limit5h))] : []),
      detailRow('滚动近 7 天估用', number(q.used7d) + ' 积分'),
      ...(q.limit7d != null ? [detailRow('手选档位周上限', number(q.limit7d) + ' 积分')] : []),
      h('a', { href: codingPlanUsageUrl(row.baseUrl), target: '_blank', rel: 'noopener noreferrer' }, '上游控制台'),
      checkButton('校验模型接口', '模型接口校验完成'),
    ]),
  })
}

const actionsCell = ({ row, table }: { row: Provider; table?: boolean }) => h('div', { class: 'cell-actions' }, [
  table && isCooling(row) ? h(NButton, {
    size: 'small', quaternary: true, type: 'warning', disabled: pending.value.has(row.id),
    title: '解除冷却', 'aria-label': '解除冷却',
    onClick: () => run(row.id, () => resetProvider(row.id), '冷却已解除'),
  }, { icon: () => h(NIcon, { component: RotateClockwise }) }) : null,
  actionButton('编辑', Pencil, () => emit('edit', row), pending.value.has(row.id)),
  deleteButton(row.id, () => deleteProvider(row.id), row.enabled || pending.value.has(row.id), row.name, row.enabled ? '请先停用渠道' : undefined),
])

const hasCloudflare = computed(() => filteredProviders.value.some(row => row.quota?.kind === 'cloudflare'))
const hasCodingPlan = computed(() => filteredProviders.value.some(row => row.quota?.kind === 'zai_coding'))
const quotaColumns: DataTableBaseColumn<Provider>[] = [
  { title: '套餐', key: 'plan', width: 108, ellipsis: { tooltip: true }, render: ({ quota: q }) => q?.kind === 'cloudflare' ? cloudflarePlanLabel(q.plan) : q?.kind === 'zai_coding' && q.tier ? q.tierLabel : '—' },
  { title: '免费余量（N）', key: 'cloudflareRemaining', width: 108, align: 'right', render: row => row.quota?.kind === 'cloudflare' ? h(quotaCell, { row, table: true }) : '—' },
  { title: '5h 已用积分', key: 'codingUsed', width: 108, align: 'right', render: row => row.quota?.kind === 'zai_coding' ? h(quotaCell, { row, table: true }) : '—' },
]
const attentionColumn: DataTableBaseColumn<Provider> = { title: '待处理原因', key: 'attention', width: 122, render: row => h(attentionCell, { row }) }
const columns = computed<DataTableBaseColumn<Provider>[]>(() => [
  { title: '名称', key: 'name', minWidth: 112, ellipsis: { tooltip: true }, sorter: (a, b) => a.name.localeCompare(b.name, 'zh-CN'), render: row => h(nameCell, { row }) },
  ...(attentionMode.value ? [attentionColumn] : []),
  { title: '类型', key: 'type', minWidth: 118, ellipsis: { tooltip: true }, render: row => h(typeCell, { row }) },
  { title: '状态', key: 'enabled', width: 90, render: row => h(stateCell, { row }) },
  { title: '代理入口', key: 'endpoint', minWidth: 144, render: row => h(endpointCell, { row }) },
  { title: '模型数', key: 'models', width: 76, align: 'right', sorter: (a, b) => a.models.length - b.models.length, render: row => h(modelsCell, { row }) },
  { title: '优先级', key: 'priority', width: 76, align: 'right', sorter: (a, b) => a.priority - b.priority, render: row => number(row.priority) },
  ...quotaColumns.filter(({ key }) => key === 'plan' ? hasCloudflare.value || hasCodingPlan.value : key === 'cloudflareRemaining' ? hasCloudflare.value : hasCodingPlan.value),
  { title: '健康状态', key: 'health', width: 88, render: row => h(NTag, { size: 'small', bordered: false, type: isCooling(row) || row.health?.failures ? 'warning' : 'success' }, {
    default: () => isCooling(row) ? '冷却中' : row.health?.failures ? '异常' : '正常',
  }) },
  { title: '失败次数', key: 'failures', width: 86, align: 'right', render: row => number(row.health?.failures) },
  { title: '冷却剩余', key: 'cooldown', width: 84, align: 'right', render: row => isCooling(row) ? `${coolingSeconds(row)} s` : '—' },
  { title: '重置日期', key: 'expiresAt', width: 136, sorter: (a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity), render: row => h('span', { title: date(row.expiresAt) }, shortDate(row.expiresAt)) },
  { title: '操作', key: 'actions', width: 126, fixed: 'right', align: 'right', render: row => h(actionsCell, { row, table: true }) },
])
</script>

<template>
  <div ref="layout" class="view-stack providers-page">
    <DataWorkspace aria-label="渠道列表">
      <template #summary>
        <MetricStrip
          label="渠道概览"
          :items="[
            {
              label: '已启用渠道',
              value: number(enabledCount),
              total: number(data.providers.length),
              icon: ArrowsShuffle,
              tone: 'accent',
              segments: channelSegments,
              sub: data.providers.length ? undefined : '尚未配置上游渠道',
            },
            {
              label: '聚合模型总数',
              value: number(totalModels),
              icon: Box,
              sub: enabledCount ? `来自 ${enabledCount} 个启用渠道的去重模型池` : '启用渠道后自动汇总可用模型',
              actionLabel: totalModels ? '可用性检测' : undefined,
              onAction: totalModels ? () => emit('navigate', 'probes') : undefined,
            },
            {
              label: '熔断冷却中',
              value: number(coolingCount),
              icon: coolingCount ? Bolt : Activity,
              tone: coolingCount ? 'warning' : 'positive',
              sub: coolingCount ? '连续失败触发保护隔离，可立即手动解除' : '当前无渠道处于冷却中',
              actionLabel: coolingCount ? '全部解除' : undefined,
              onAction: coolingCount ? resetAllCooling : undefined,
            },
          ]"
        />
      </template>

      <template #toolbar>
        <div class="content-toolbar registry-toolbar provider-toolbar">
          <div class="toolbar-controls provider-filters">
            <n-input
              v-model:value="search"
              clearable
              class="search-input"
              placeholder="搜索渠道名称、标识或平台…"
              :input-props="{ autocomplete: 'off', 'aria-label': '搜索渠道' }"
            >
              <template #prefix><n-icon :component="Search" /></template>
            </n-input>
            <n-select
              v-model:value="channelType"
              clearable
              class="compact-select type-select"
              :options="typeOptions"
              placeholder="全部类型"
              aria-label="筛选渠道类型"
            />
            <n-select
              v-model:value="channelState"
              class="compact-select"
              :options="stateOptions"
              aria-label="筛选渠道状态"
            />
            <n-button v-if="hasActiveFilters" quaternary size="small" @click="clearFilters">
              <template #icon><n-icon :component="RotateClockwise" /></template>重置
            </n-button>
          </div>

          <div class="toolbar-right-actions">
            <div v-if="!compact" class="view-mode-switch" role="group" aria-label="切换渠道视图">
              <button
                type="button"
                :class="['mode-btn', { active: viewMode === 'table' }]"
                aria-label="表格视图"
                title="高密调度表格视图"
                @click="viewMode = 'table'"
              >
                <n-icon :component="Table" :size="15" />
                <span>表格</span>
              </button>
              <button
                type="button"
                :class="['mode-btn', { active: viewMode === 'grid' }]"
                aria-label="卡片视图"
                title="路由拓扑卡片视图"
                @click="viewMode = 'grid'"
              >
                <n-icon :component="LayoutGrid" :size="15" />
                <span>卡片</span>
              </button>
            </div>
            <n-button @click="previewShow = true">
              <template #icon><n-icon :component="Route" /></template>路由预览
            </n-button>
            <n-button type="primary" :disabled="!data.types.length" @click="emit('edit', null)">
              <template #icon><n-icon :component="Plus" /></template>添加渠道
            </n-button>
          </div>
        </div>
      </template>

      <!-- 窄屏移动端分字段列表 -->
      <n-spin v-if="compact" :show="loading">
        <ul v-if="visibleProviders.length" class="channel-list">
          <li v-for="row in visibleProviders" :key="row.id" class="channel-record">
            <div class="channel-record-head">
              <div class="record-title-wrap">
                <span class="priority-badge">P{{ row.priority }}</span>
                <span class="provider-name">{{ row.name }}</span>
              </div>
              <typeCell :row="row" />
            </div>
            <dl class="channel-record-fields">
              <div v-if="attentionMode" class="span-2"><dt>待处理原因</dt><dd><attentionCell :row="row" /></dd></div>
              <div><dt>状态</dt><dd><stateCell :row="row" /></dd></div>
              <div><dt>健康状态</dt><dd><healthCell :row="row" /></dd></div>
              <div class="span-2"><dt>代理入口</dt><dd><endpointCell :row="row" /></dd></div>
              <div v-if="row.quota" class="span-2"><dt>套餐与余量</dt><dd><quotaCell :row="row" /></dd></div>
              <div><dt>模型数</dt><dd>{{ number(row.models.length) }}</dd></div>
              <div><dt>优先级</dt><dd>{{ row.priority }}</dd></div>
              <div><dt>重置日期</dt><dd>{{ shortDate(row.expiresAt) }}</dd></div>
              <div><dt class="visually-hidden">操作</dt><dd><actionsCell :row="row" /></dd></div>
            </dl>
          </li>
        </ul>
        <n-empty v-else class="workspace-empty" :description="emptyDescription">
          <template #icon><n-icon :component="ArrowsShuffle" /></template>
          <template v-if="data.providers.length" #extra><n-button size="small" @click="clearFilters">清除筛选</n-button></template>
        </n-empty>
      </n-spin>

      <!-- 桌面端：路由拓扑卡片矩阵视图 -->
      <n-spin v-else-if="viewMode === 'grid'" :show="loading">
        <div v-if="visibleProviders.length" class="provider-grid">
          <article
            v-for="row in visibleProviders"
            :key="row.id"
            :class="['provider-card', { disabled: !row.enabled, cooling: isCooling(row), healthy: row.enabled && !isCooling(row) }]"
          >
            <header class="pcard-head">
              <div class="pcard-title-group">
                <span class="priority-badge" :title="`调度优先级 ${row.priority}（数值越小越优先）`">P{{ row.priority }}</span>
                <h3 class="provider-name" :title="row.name">{{ row.name }}</h3>
              </div>
              <stateCell :row="row" />
            </header>

            <div class="pcard-meta-row">
              <div class="pcard-tags">
                <typeCell :row="row" />
                <span v-if="upstreamHost(row.baseUrl)" class="host-chip" :title="row.baseUrl">
                  <n-icon :component="Route" :size="12" />{{ upstreamHost(row.baseUrl) }}
                </span>
              </div>
              <healthCell :row="row" />
            </div>

            <div v-if="attentionMode" class="pcard-endpoint-box">
              <span class="pcard-field-label">待处理原因</span>
              <attentionCell :row="row" />
            </div>

            <div class="pcard-endpoint-box">
              <span class="pcard-field-label">独立入口</span>
              <endpointCell :row="row" />
            </div>

            <div v-if="row.quota" class="pcard-endpoint-box">
              <span class="pcard-field-label">套餐余量</span>
              <quotaCell :row="row" />
            </div>

            <div class="pcard-models-box">
              <div class="pcard-models-head">
                <span class="pcard-field-label">模型映射</span>
                <modelsCell :row="row" />
              </div>
              <div v-if="row.models.length" class="pcard-model-samples">
                <code v-for="m in row.models.slice(0, 3)" :key="m.id" class="sample-model-chip">{{ m.id }}</code>
                <span v-if="row.models.length > 3" class="sample-more">+{{ row.models.length - 3 }}</span>
              </div>
              <span v-else class="muted">尚未配置模型映射</span>
            </div>

            <footer class="pcard-foot">
              <span class="pcard-expiry" :title="row.expiresAt ? `凭据重置/到期：${date(row.expiresAt)}` : undefined">
                <n-icon :component="Clock" :size="13" />
                <span>{{ row.expiresAt ? shortDate(row.expiresAt) : '长期有效' }}</span>
              </span>
              <actionsCell :row="row" />
            </footer>
          </article>
        </div>
        <n-empty v-else class="workspace-empty" :description="emptyDescription">
          <template #icon><n-icon :component="ArrowsShuffle" /></template>
          <template #extra>
            <n-button v-if="data.providers.length" size="small" @click="clearFilters">清除筛选</n-button>
            <n-button v-else size="small" type="primary" :disabled="!data.types.length" @click="emit('edit', null)">添加第一个渠道</n-button>
          </template>
        </n-empty>
      </n-spin>

      <!-- 桌面端：一列一义自适应调度表格视图 -->
      <AdaptiveDataTable
        v-else
        class="providers-table"
        :columns="columns"
        :data="visibleProviders"
        :loading="loading"
        :bordered="false"
        size="small"
        :row-key="(p: Provider) => p.id"
      >
        <template #empty>
          <n-empty :description="emptyDescription">
            <template #icon><n-icon :component="ArrowsShuffle" /></template>
            <template v-if="data.providers.length" #extra><n-button size="small" @click="clearFilters">清除筛选</n-button></template>
          </n-empty>
        </template>
      </AdaptiveDataTable>

      <template #footer>
        <span>共 {{ number(filteredProviders.length) }} 个渠道</span>
        <span><i class="status-dot" aria-hidden="true" />{{ number(enabledCount) }} 个已启用</span>
        <n-pagination v-if="pageCount > 1" v-model:page="page" :page-count="pageCount" :page-slot="compact ? 3 : 5" size="small" />
        <button type="button" class="footer-link" @click="emit('navigate', 'docs')">
          接入方式<n-icon :component="ArrowUpRight" :size="14" />
        </button>
      </template>
    </DataWorkspace>
    <RoutePreview v-model:show="previewShow" />
    <ProviderDisableConfirm v-model:provider-id="disableProviderId" @confirm="confirmDisable" />
  </div>
</template>
