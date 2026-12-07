<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import { NEmpty, NModal, NSelect, NTag, type DataTableColumns } from 'naive-ui'
import AdaptiveDataTable from '@/components/ui/AdaptiveDataTable.vue'
import { useConsoleStore } from '@/store/console'
import { previewRoute, type RoutePreviewRow } from '@/utils/route-preview'

const show = defineModel<boolean>('show', { required: true })
const { data, now } = useConsoleStore()
const keyId = ref<string | null>(null)
const model = ref<string | null>(null)
const endpoint = ref('')

const key = computed(() => data.value.keys.find(k => k.id === keyId.value))
const keyOptions = computed(() => {
  const keys = data.value.keys
  const counts = new Map<string, number>()
  for (const { name } of keys) counts.set(name, (counts.get(name) ?? 0) + 1)
  return keys.map(k => ({ label: (counts.get(k.name) ?? 0) > 1 ? `${k.name} · ${k.prefix}` : k.name, value: k.id }))
})
const modelIds = computed(() => [...new Set(data.value.providers.flatMap(p => p.models.map(m => m.id)))])
const modelOptions = computed(() => modelIds.value.slice().sort((a, b) => a.localeCompare(b)).map(id => ({ label: id, value: id })))
const endpoints = computed(() => [
  { label: '/v1（统一入口）', value: '' },
  ...data.value.providers.map(p => ({ label: `/p/${p.slug || p.id}/v1`, value: p.id })),
])

watch([show, data], ([open]) => {
  if (!open) return
  const { keys, providers } = data.value
  if (!key.value) keyId.value = (keys.find(k => k.enabled && (!k.expiresAt || k.expiresAt > now.value)) ?? keys[0])?.id ?? null
  if (endpoint.value && !providers.some(p => p.id === endpoint.value)) endpoint.value = ''
  if (!model.value || !modelIds.value.includes(model.value)) {
    const selectedKey = key.value
    const preferred = providers.flatMap(p => p.enabled && selectedKey?.providerIds.includes(p.id) ? p.models : [])
      .find(m => !selectedKey?.modelAllowlist?.length || selectedKey.modelAllowlist.includes(m.id))
    model.value = preferred?.id ?? modelIds.value[0] ?? null
  }
})

const rows = computed(() => key.value && model.value ? previewRoute(data.value.providers, key.value, model.value, endpoint.value, now.value) : [])
const emptyText = computed(() => !keyOptions.value.length ? '暂无 API Key'
  : !modelOptions.value.length ? '暂无模型映射'
  : !key.value ? '请选择 API Key'
  : !model.value ? '请选择模型'
  : '没有匹配的渠道')
const tagTypes = { 首选: 'success', 候补: 'info', 排除: 'default' } as const
const columns: DataTableColumns<RoutePreviewRow> = [
  { title: '渠道', key: 'name', minWidth: 110, ellipsis: { tooltip: true } },
  { title: '地址标识', key: 'slug', minWidth: 112, ellipsis: { tooltip: true }, render: row => h('code', row.slug) },
  { title: '优先级', key: 'priority', width: 72, align: 'right' },
  { title: '上游模型', key: 'upstream', minWidth: 140, ellipsis: { tooltip: true }, render: row => row.upstream ? h('code', row.upstream) : '—' },
  { title: '角色', key: 'status', width: 82, render: row => h(NTag, { size: 'small', bordered: false, type: tagTypes[row.status] }, () => row.status) },
  { title: '排除原因', key: 'reason', minWidth: 172, ellipsis: { tooltip: true }, render: row => row.reason || '—' },
]
</script>

<template>
  <n-modal
    v-model:show="show" preset="card" title="路由预览" class="route-preview-modal"
    style="width: min(860px, calc(100vw - 24px))" role="dialog" aria-modal="true" aria-label="路由预览"
  >
    <div class="route-preview-fields">
      <label>
        <span>API Key</span>
        <n-select v-model:value="keyId" :options="keyOptions" filterable placeholder="选择密钥" aria-label="预览密钥" />
      </label>
      <label>
        <span>模型</span>
        <n-select v-model:value="model" :options="modelOptions" filterable placeholder="选择模型" aria-label="预览模型" />
      </label>
      <label>
        <span>请求入口</span>
        <n-select v-model:value="endpoint" :options="endpoints" filterable aria-label="预览请求入口" />
      </label>
    </div>

    <template v-if="rows.length">
      <div class="route-preview-grid">
        <AdaptiveDataTable class="route-preview-table" :columns="columns" :data="rows" :row-key="(row: RoutePreviewRow) => row.id" :bordered="false" size="small" :max-height="300" />
      </div>
      <ul class="route-preview-list" aria-label="路由候选渠道">
        <li v-for="row in rows" :key="row.id" class="compact-record">
          <div class="compact-record-head">
            <strong>{{ row.name }}</strong>
            <n-tag size="small" :bordered="false" :type="tagTypes[row.status]">{{ row.status }}</n-tag>
          </div>
          <dl class="compact-record-fields">
            <div><dt>地址标识</dt><dd><code>{{ row.slug }}</code></dd></div>
            <div><dt>优先级</dt><dd>{{ row.priority }}</dd></div>
            <div><dt>上游模型</dt><dd><code>{{ row.upstream || '—' }}</code></dd></div>
            <div v-if="row.reason"><dt>排除原因</dt><dd>{{ row.reason }}</dd></div>
          </dl>
        </li>
      </ul>
    </template>
    <n-empty v-else class="route-preview-empty" :description="emptyText" />

    <p class="route-preview-note">预览不发请求、不扣额度；限流、配额及最终切换结果以实际请求为准。</p>
  </n-modal>
</template>

<style scoped>
.route-preview-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1fr); gap: 12px; margin-bottom: 14px; }
.route-preview-fields label { display: grid; min-width: 0; gap: 4px; color: var(--text-secondary); font-size: 12px; }
.route-preview-grid { border: 1px solid var(--border); border-radius: var(--radius-md); overflow: hidden; }
.route-preview-list { display: none; }
.route-preview-empty { padding-block: 18px; }
.route-preview-note { margin: 10px 0 0; color: var(--muted); font-size: 12px; line-height: 1.5; }

@media (max-width: 768px) {
  .route-preview-grid { display: none; }
  .route-preview-list { display: grid; gap: 8px; padding: 0; margin: 0; max-height: min(35vh, 300px); overflow: auto; list-style: none; }
  .route-preview-list strong, .route-preview-list code { overflow-wrap: anywhere; }
}
@media (max-width: 540px) {
  .route-preview-fields { grid-template-columns: minmax(0, 1fr); gap: 8px; }
}
</style>
