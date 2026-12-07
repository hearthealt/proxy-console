<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import { NButton, NModal, NPagination, NTag, type DataTableColumns } from 'naive-ui'
import AdaptiveDataTable from '@/components/ui/AdaptiveDataTable.vue'
import { useConsoleStore } from '@/store/console'
import { disableImpactOrder, providerDisableImpact, type DisableImpactRow } from '@/utils/provider-operations'

const providerId = defineModel<string | null>('providerId', { required: true })
defineProps<{ saveChanges?: boolean }>()
const emit = defineEmits<{ confirm: [id: string] }>()
const { data, now } = useConsoleStore()
const provider = computed(() => data.value.providers.find(p => p.id === providerId.value))
const endpoint = computed(() => provider.value ? `/p/${provider.value.slug || provider.value.id}/v1` : '')
const rows = computed(() => provider.value ? providerDisableImpact(provider.value, data.value.providers, data.value.keys, now.value) : [])
const counts = computed(() => {
  const tally = { lost: 0, cooling: 0, backup: 0 }
  for (const row of rows.value) tally[row.status]++
  return tally
})
const page = ref(1)
const pageSize = 5
const pageCount = computed(() => Math.max(1, Math.ceil(rows.value.length / pageSize)))
const pageRows = computed(() => rows.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch(providerId, () => { page.value = 1 })
watch(pageCount, count => { if (page.value > count) page.value = count })

const labels = { lost: '无候补', cooling: '候补均冷却', backup: '有候补' }
const tones = { lost: 'error', cooling: 'warning', backup: 'info' } as const
const columns: DataTableColumns<DisableImpactRow> = [
  { title: '密钥名称', key: 'keyName', minWidth: 120, ellipsis: { tooltip: true } },
  { title: '密钥前缀', key: 'keyPrefix', minWidth: 152, ellipsis: { tooltip: true }, render: row => h('code', row.keyPrefix) },
  { title: '模型 ID', key: 'model', minWidth: 140, ellipsis: { tooltip: true }, render: row => h('code', row.model) },
  { title: '候补状态', key: 'status', width: 116, render: row => h(NTag, { size: 'small', bordered: false, type: tones[row.status] }, { default: () => labels[row.status] }) },
]

function confirm() {
  if (!provider.value?.enabled) return
  emit('confirm', provider.value.id)
}
</script>

<template>
  <n-modal
    :show="providerId !== null"
    preset="card"
    size="small"
    class="provider-disable-modal"
    style="width: min(740px, calc(100vw - 24px))"
    aria-label="停用渠道影响"
    :mask-closable="false"
    @update:show="!$event && (providerId = null)"
  >
    <template #header>停用渠道<span v-if="provider"> · {{ provider.name }}</span></template>

    <template v-if="provider?.enabled">
      <p class="disable-endpoint">独立入口 <code>{{ endpoint }}</code> 停用后不可用。</p>
      <div class="disable-summary" role="group" aria-label="统一入口候补统计">
        <strong>统一入口 <code>/v1</code></strong>
        <template v-if="rows.length">
          <n-tag v-for="status in disableImpactOrder" :key="status" size="small" :bordered="false" :type="tones[status]">
            {{ labels[status] }} {{ counts[status] }}
          </n-tag>
        </template>
      </div>
      <template v-if="rows.length">
        <div class="disable-impact-table">
          <AdaptiveDataTable :columns="columns" :data="pageRows" :row-key="(row: DisableImpactRow) => row.id" :bordered="false" size="small" />
        </div>
        <ul class="disable-impact-list" aria-label="受影响的密钥与模型">
          <li v-for="row in pageRows" :key="row.id" class="compact-record">
            <div class="compact-record-head">
              <strong>{{ row.keyName }}</strong>
              <n-tag size="small" :bordered="false" :type="tones[row.status]">{{ labels[row.status] }}</n-tag>
            </div>
            <dl class="compact-record-fields">
              <div><dt>密钥前缀</dt><dd><code>{{ row.keyPrefix }}</code></dd></div>
              <div><dt>模型 ID</dt><dd><code>{{ row.model }}</code></dd></div>
            </dl>
          </li>
        </ul>
        <div v-if="pageCount > 1" class="disable-impact-pages">
          <span>共 {{ rows.length }} 组密钥与模型</span>
          <n-pagination v-model:page="page" :page-count="pageCount" :page-slot="3" size="small" />
        </div>
        <p class="disable-note">仅按已保存的权限、模型映射和冷却状态判断，不检查实时配额或上游可用性。</p>
      </template>
      <p v-else class="disable-note">无有效 API Key 授权调用此渠道的模型。</p>
    </template>
    <p v-else class="disable-note">渠道已停用或不存在，请返回查看最新配置。</p>

    <template #footer>
      <div class="disable-actions">
        <n-button @click="providerId = null">取消</n-button>
        <n-button type="error" :disabled="!provider?.enabled" @click="confirm">{{ saveChanges ? '确认停用并保存' : '确认停用' }}</n-button>
      </div>
    </template>
  </n-modal>
</template>

<style scoped>
.provider-disable-modal :deep(.n-card-header__main) { min-width: 0; overflow-wrap: anywhere; }
.disable-endpoint { margin: 0 0 12px; overflow-wrap: anywhere; color: var(--text-secondary); }
.disable-endpoint code { color: var(--text-strong); }
.disable-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin-bottom: 8px; font-variant-numeric: tabular-nums; }
.disable-impact-table, .disable-impact-list { border: 1px solid var(--border); border-radius: var(--radius-md); overflow: hidden; }
.disable-impact-list { display: none; margin: 0; padding: 0; list-style: none; }
.disable-impact-list .compact-record { padding: 8px 10px; }
.disable-impact-list .compact-record-fields { margin-top: 6px; }
.disable-impact-pages { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; margin-top: 8px; color: var(--muted); font-size: 12px; }
.disable-note { margin: 8px 0 0; color: var(--muted); font-size: 12px; }
.disable-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
@media (max-width: 650px) {
  .disable-impact-table { display: none; }
  .disable-impact-list { display: block; }
}
</style>
