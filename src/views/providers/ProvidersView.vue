<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import { NButton, NIcon, NInput, NSelect, NDataTable, NSwitch, NTag, NEmpty, NSpin, NPagination, type DataTableColumns } from 'naive-ui'
import { Plus, Pencil, Search, ArrowUpRight, ArrowsShuffle, Box, Activity, Copy } from '@vicons/tabler'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import { updateProvider, deleteProvider, resetProvider } from '@/api/providers'
import { date, number } from '@/utils/format'
import { useConsoleStore } from '@/store/console'
import { preference } from '@/store/preferences'
import { useTableActions } from '@/composables/useTableActions'
import { useElementWidth } from '@/composables/useElementWidth'
import type { Provider } from '@/types'

const emit = defineEmits<{ edit: [Provider | null]; navigate: [string] }>()
const { data, now, loading, pending } = useConsoleStore()
const { run, copyText, actionButton, deleteButton } = useTableActions()
const search = ref(''), channelState = preference('channelState', 'all'), channelType = preference<string | null>('channelType', null)
const stateOptions = [{ label: '全部状态', value: 'all' }, { label: '启用', value: 'enabled' }, { label: '停用', value: 'disabled' }]
const typeOptions = computed(() => data.value.types.map(t => ({ label: t.label, value: t.type })))
const layout = ref<HTMLElement | null>(null), width = useElementWidth(layout)
const compact = computed(() => width.value > 0 && width.value < 680)
const page = ref(1), pageSize = 12

const enabledCount = computed(() => data.value.providers.filter(p => p.enabled).length)
const totalModels = computed(() => new Set(data.value.providers.filter(p => p.enabled).flatMap(p => p.models.map(m => m.id))).size)
const isCooling = (p: Provider) => Boolean(p.health?.openUntil && p.health.openUntil > now.value)
const coolingCount = computed(() => data.value.providers.filter(isCooling).length)
const filteredProviders = computed(() => data.value.providers.filter(p => (
  (!search.value.trim() || (p.name + ' ' + p.slug).toLowerCase().includes(search.value.trim().toLowerCase())) &&
  (!channelType.value || p.type === channelType.value) &&
  (channelState.value === 'all' || (channelState.value === 'enabled' ? p.enabled : !p.enabled))
)))
const pageCount = computed(() => Math.max(1, Math.ceil(filteredProviders.value.length / pageSize)))
const visibleProviders = computed(() => filteredProviders.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch([search, channelType, channelState], () => { page.value = 1 })
watch(pageCount, count => { if (page.value > count) page.value = count })

function clearFilters() { search.value = ''; channelState.value = 'all'; channelType.value = null }
const nameCell = ({ row }: { row: Provider }) => h('span', { class: 'provider-name', title: row.name }, row.name)
const typeCell = ({ row }: { row: Provider }) => h(NTag, { size: 'small', bordered: false, type: row.type === 'workbuddy' ? 'info' : 'default' }, { default: () => typeOptions.value.find(t => t.value === row.type)?.label ?? row.type })
const stateCell = ({ row }: { row: Provider }) => h('div', { class: 'channel-state' }, [
  h(NSwitch, { size: 'small', value: row.enabled, loading: pending.value.has(row.id), disabled: pending.value.has(row.id), 'aria-label': `启用 ${row.name}`, onUpdateValue: enabled => run(row.id, () => updateProvider(row.id, { enabled })) }),
  h('span', { class: row.enabled ? 'state-on' : 'muted' }, row.enabled ? '启用' : '停用'),
])
const endpointCell = ({ row }: { row: Provider }) => {
  const path = '/p/' + (row.slug || row.id) + '/v1', full = window.location.origin + path
  return h('button', { class: 'endpoint', title: full, onClick: () => copyText(full), 'aria-label': `复制代理入口 ${full}` }, [h('code', path), h(NIcon, { component: Copy, size: 14 })])
}
const healthCell = ({ row }: { row: Provider }) => isCooling(row)
  ? h(NButton, { size: 'tiny', secondary: true, type: 'warning', disabled: pending.value.has(row.id), onClick: () => run(row.id, () => resetProvider(row.id), '冷却已解除') }, { default: () => '冷却中 · 重置' })
  : h(NTag, { size: 'small', bordered: false, type: row.health?.failures ? 'warning' : 'success' }, { default: () => row.health?.failures ? `失败 ${row.health.failures}` : '正常' })
const actionsCell = ({ row }: { row: Provider }) => h('div', { class: 'cell-actions' }, [
  actionButton('编辑', Pencil, () => emit('edit', row), pending.value.has(row.id)),
  deleteButton(row.id, () => deleteProvider(row.id), row.enabled || pending.value.has(row.id), row.name, row.enabled ? '请先停用渠道' : undefined),
])
const columns: DataTableColumns<Provider> = [
  { title: '名称', key: 'name', width: 143, ellipsis: { tooltip: true }, render: row => h(nameCell, { row }) },
  { title: '类型', key: 'type', width: 111, render: row => h(typeCell, { row }) },
  { title: '状态', key: 'enabled', width: 101, render: row => h(stateCell, { row }) },
  { title: '代理入口', key: 'endpoint', minWidth: 160, render: row => h(endpointCell, { row }) },
  { title: '模型数', key: 'models', width: 64, align: 'center', render: row => number(row.models.length) },
  { title: '优先级', key: 'priority', width: 64, align: 'center' },
  { title: '健康状态', key: 'health', width: 107, render: row => h(healthCell, { row }) },
  { title: '重置日期', key: 'expiresAt', width: 150, render: row => date(row.expiresAt) },
  { title: '操作', key: 'actions', width: 110, fixed: 'right', align: 'right', render: row => h(actionsCell, { row }) },
]
</script>

<template>
  <div ref="layout" class="view-stack providers-page">
    <DataWorkspace aria-label="渠道列表">
      <template #summary>
        <MetricStrip label="渠道概览" :items="[
          { label: '已启用渠道', value: number(enabledCount), total: number(data.providers.length), icon: ArrowsShuffle, tone: 'accent' },
          { label: '聚合模型总数', value: number(totalModels), icon: Box },
          { label: '熔断冷却中', value: number(coolingCount), icon: Activity, tone: coolingCount ? 'warning' : undefined },
        ]" />
      </template>
      <template #toolbar>
        <div class="content-toolbar registry-toolbar provider-toolbar">
          <div class="toolbar-controls provider-filters">
            <n-input v-model:value="search" clearable class="search-input" placeholder="搜索渠道" :input-props="{ autocomplete: 'off', 'aria-label': '搜索渠道' }"><template #prefix><n-icon :component="Search" /></template></n-input>
            <n-select v-model:value="channelType" clearable class="compact-select" :options="typeOptions" placeholder="全部类型" aria-label="筛选渠道类型" />
            <n-select v-model:value="channelState" class="compact-select" :options="stateOptions" aria-label="筛选渠道状态" />
          </div>
          <n-button type="primary" :disabled="!data.types.length" @click="emit('edit', null)"><template #icon><n-icon :component="Plus" /></template>添加渠道</n-button>
        </div>
      </template>
      <n-data-table v-if="!compact" :columns="columns" :data="visibleProviders" :loading="loading" :bordered="false" :scroll-x="1010" size="small" :row-key="(p: Provider) => p.id">
        <template #empty><n-empty :description="data.providers.length ? '无匹配渠道' : '暂无渠道'"><template v-if="data.providers.length" #extra><n-button size="small" @click="clearFilters">清除筛选</n-button></template></n-empty></template>
      </n-data-table>
      <n-spin v-else :show="loading">
        <ul v-if="visibleProviders.length" class="channel-list">
          <li v-for="row in visibleProviders" :key="row.id" class="channel-record">
            <div class="channel-record-head"><nameCell :row="row" /><typeCell :row="row" /></div>
            <dl class="channel-record-fields">
              <div><dt>状态</dt><dd><stateCell :row="row" /></dd></div>
              <div><dt>健康状态</dt><dd><healthCell :row="row" /></dd></div>
              <div class="span-2"><dt>代理入口</dt><dd><endpointCell :row="row" /></dd></div>
              <div><dt>模型数</dt><dd>{{ number(row.models.length) }}</dd></div>
              <div><dt>优先级</dt><dd>{{ row.priority }}</dd></div>
              <div><dt>重置日期</dt><dd>{{ date(row.expiresAt) }}</dd></div>
              <div><dt class="visually-hidden">操作</dt><dd><actionsCell :row="row" /></dd></div>
            </dl>
          </li>
        </ul>
        <n-empty v-else class="workspace-empty" :description="data.providers.length ? '无匹配渠道' : '暂无渠道'"><template v-if="data.providers.length" #extra><n-button size="small" @click="clearFilters">清除筛选</n-button></template></n-empty>
      </n-spin>
      <template #footer>
        <span>共 {{ number(filteredProviders.length) }} 个渠道</span>
        <span><i class="status-dot" aria-hidden="true" />{{ number(enabledCount) }} 个已启用</span>
        <n-pagination v-if="pageCount > 1" v-model:page="page" :page-count="pageCount" :page-slot="compact ? 3 : 5" size="small" />
        <button type="button" class="footer-link" @click="emit('navigate', 'docs')">接入方式<n-icon :component="ArrowUpRight" /></button>
      </template>
    </DataWorkspace>
  </div>
</template>
