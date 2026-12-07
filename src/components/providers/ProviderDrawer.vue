<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  NDrawer, NDrawerContent, NForm, NFormItem, NInput, NInputNumber,
  NSelect, NButton, NTable, NIcon, NTabs, NTabPane, NSwitch, NTag, useMessage,
} from 'naive-ui'
import { ArrowUpRight, Plus, Refresh, Search, Trash } from '@vicons/tabler'
import { channelGuideHref } from '@/router'
import { createProvider, updateProvider, discoverModels, refreshProvider } from '@/api/providers'
import { date, shortDate, number } from '@/utils/format'
import { cloudflarePlanLabel, cloudflareQuotaSource, codingPlanUsageUrl } from '@/utils/provider-quota'
import { useConsoleStore } from '@/store/console'
import type { Bootstrap, Provider, ProviderQuota, ProviderType } from '@/types'
import { providerForms } from '@/providers'
import { useUnsaved } from '@/composables/useUnsaved'
import ProviderDisableConfirm from './ProviderDisableConfirm.vue'

const props = defineProps<{ show: boolean; provider: Provider | null; types: Bootstrap['types'] }>()
const emit = defineEmits<{ 'update:show': [boolean]; saved: [] }>()

const message = useMessage()
const { data, inspectQuota } = useConsoleStore()
const form = ref<Provider>({
  id: '', slug: '', name: '', type: 'workbuddy', enabled: false, priority: 10,
  baseUrl: '', proxy: '', timeoutMs: 600000, models: [],
})
const busy = ref(false)
const disableProviderId = ref<string | null>(null)
const closeBlocked = computed(() => busy.value || disableProviderId.value !== null)
const quotaBusy = ref(false)
const liveQuota = ref<ProviderQuota | undefined>(undefined)
const modelSearch = ref('')

const typeOptions = computed(() => props.types.map(t => ({ label: t.label, value: t.type })))
const activeTab = ref('connection')
const definition = computed(() => props.types.find(t => t.type === form.value.type))
const capabilities = computed(() => definition.value?.capabilities)
const baseUrlOptions = computed(() => definition.value?.baseUrlOptions)
const isCloudflare = computed(() => form.value.type === 'cloudflare')
const inlineCredentials = computed(() => form.value.type === 'zai' || isCloudflare.value)
const accountChanged = computed(() => isCloudflare.value && form.value.accountId?.trim().toLowerCase() !== props.provider?.accountId)

const inlineKeyRequired = computed(() => {
  if (!props.provider) return true
  if (!form.value.apiKeySet) return form.value.enabled
  if (isCloudflare.value) return accountChanged.value
  try {
    return new URL(props.provider.baseUrl).origin !== new URL(form.value.baseUrl).origin
  } catch {
    return true
  }
})

const activeCredentialForm = computed(() => providerForms[form.value.type])
const catalog = ref<string[]>([])
const selectedModels = ref<string[]>([])

const catalogOptions = computed(() => {
  const mapped = new Set(form.value.models.flatMap(model => [model.id.trim(), model.upstream.trim()]))
  return catalog.value.filter(id => !mapped.has(id)).map(id => ({ value: id, label: id }))
})

const filteredModelEntries = computed(() => {
  const q = modelSearch.value.trim().toLowerCase()
  return form.value.models
    .map((model, realIndex) => ({ model, realIndex }))
    .filter(entry => !q || entry.model.id.toLowerCase().includes(q) || entry.model.upstream.toLowerCase().includes(q))
})

const catalogConnectionDirty = computed(() => !!props.provider && (
  accountChanged.value || form.value.baseUrl !== props.provider.baseUrl || form.value.proxy !== props.provider.proxy || !!form.value.apiKey?.trim()
))

function clearCatalog() {
  catalog.value = []
  selectedModels.value = []
}

watch(() => [form.value.baseUrl, form.value.proxy, form.value.accountId, form.value.apiKey], clearCatalog)

const { markSaved, requestClose, dirty } = useUnsaved(
  () => JSON.stringify(form.value),
  () => closeBlocked.value,
  () => emit('update:show', false),
)

function updateBaseUrl(value: string) {
  if (!props.provider) {
    const defaultMapping = (baseUrl: string) => {
      const id = baseUrlOptions.value?.find(option => option.value === baseUrl)?.defaultModel
      return id ? { id, upstream: id } : definition.value?.defaults.models[0]
    }
    const oldDefault = defaultMapping(form.value.baseUrl)
    const nextDefault = defaultMapping(value)
    const [current] = form.value.models
    if (oldDefault && nextDefault && form.value.models.length === 1 && current.id === oldDefault.id && current.upstream === oldDefault.upstream) {
      form.value.models = [{ ...nextDefault }]
    }
  }
  form.value.baseUrl = value
}

function reset(type: ProviderType) {
  const defaults = props.types.find(t => t.type === type)?.defaults
  if (defaults) form.value = { ...JSON.parse(JSON.stringify(defaults)), id: '', accessToken: '', refreshToken: '', apiKey: '', cookie: '' }
}

watch(() => props.show, value => {
  if (!value) return
  activeTab.value = 'connection'
  modelSearch.value = ''
  clearCatalog()
  if (props.provider) {
    const { quota, ...rest } = JSON.parse(JSON.stringify(props.provider))
    form.value = { ...rest, accessToken: '', refreshToken: '', apiKey: '', cookie: '' }
    liveQuota.value = quota
  } else {
    reset('workbuddy')
    liveQuota.value = undefined
  }
  markSaved()
}, { immediate: true })

async function checkQuota() {
  if (!props.provider?.apiKeySet || busy.value || quotaBusy.value) return
  if (dirty.value) {
    message.warning('请先保存当前修改，再检测')
    return
  }
  quotaBusy.value = true
  try {
    const res = await inspectQuota(props.provider.id)
    liveQuota.value = res.quota
    emit('saved')
    message.success(res.quota.kind === 'cloudflare' ? 'Cloudflare 检测完成' : '模型接口校验完成')
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    quotaBusy.value = false
  }
}

async function save() {
  if (closeBlocked.value) return
  if (isCloudflare.value && !/^[a-f0-9]{32}$/i.test(form.value.accountId?.trim() || '')) {
    activeTab.value = 'connection'
    message.error('请填写 32 位 Cloudflare Account ID')
    return
  }
  if (inlineCredentials.value && inlineKeyRequired.value && !form.value.apiKey?.trim()) {
    activeTab.value = 'connection'
    message.error(isCloudflare.value ? '请填写对应账户的 Cloudflare API Token' : '请填写对应平台的 API Key')
    return
  }
  const saved = data.value.providers.find(p => p.id === props.provider?.id)
  if (saved?.enabled && !form.value.enabled) {
    disableProviderId.value = saved.id
    return
  }
  await saveProvider()
}

function confirmDisable(id: string) {
  if (disableProviderId.value !== id || props.provider?.id !== id || form.value.enabled) return
  disableProviderId.value = null
  return saveProvider()
}

async function saveProvider() {
  busy.value = true
  try {
    const payload: Partial<Provider> = JSON.parse(JSON.stringify(form.value))
    if (props.provider?.proxyAuthenticated && payload.proxy === props.provider.proxy) delete payload.proxy
    if (props.provider) await updateProvider(props.provider.id, payload)
    else await createProvider(payload)
    message.success('已保存')
    markSaved()
    emit('saved')
    emit('update:show', false)
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function refreshToken() {
  if (!props.provider || busy.value) return
  busy.value = true
  try {
    const fresh = await refreshProvider(props.provider.id)
    Object.assign(form.value, {
      expiresAt: fresh.expiresAt,
      lastRefreshAt: fresh.lastRefreshAt,
      lastRefreshOk: fresh.lastRefreshOk,
      lastRefreshError: fresh.lastRefreshError,
    })
    markSaved()
    emit('saved')
    message.success('凭据已续期')
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

async function loadModels() {
  if (!props.provider || busy.value) return
  if (inlineCredentials.value && catalogConnectionDirty.value) {
    message.warning('请先保存连接设置，再获取模型')
    return
  }
  clearCatalog()
  busy.value = true
  try {
    const result = await discoverModels(props.provider.id)
    if (inlineCredentials.value) {
      catalog.value = result.models
      if (!catalog.value.length) message.info('未找到可导入的模型，可手动添加模型 ID')
      else if (!catalogOptions.value.length) message.info(`目录中的 ${catalog.value.length} 个模型均已配置`)
      return
    }
    const seen = new Set(form.value.models.map(m => m.id))
    for (const id of result.models) if (!seen.has(id)) form.value.models.push({ id, upstream: id })
    message.success('已获取，保存后生效')
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    busy.value = false
  }
}

function importModels() {
  const available = new Set(catalogOptions.value.map(option => option.value))
  const ids = selectedModels.value.filter(id => available.has(id))
  if (!ids.length) return
  if (form.value.models.length + ids.length > 500) {
    message.warning('最多配置 500 个模型映射')
    return
  }
  form.value.models.push(...ids.map(id => ({ id, upstream: id })))
  selectedModels.value = []
  message.success('已添加，保存后生效')
}

function addBlankModel() {
  modelSearch.value = ''
  form.value.models.push({ id: '', upstream: '' })
}
</script>

<template>
  <n-drawer
    class="console-drawer"
    :show="show"
    :width="720"
    :auto-focus="true"
    :mask-closable="!closeBlocked"
    :close-on-esc="!closeBlocked"
    @update:show="!$event && requestClose()"
  >
    <n-drawer-content :closable="!closeBlocked" :native-scrollbar="false">
      <template #header>
        <div class="drawer-title-bar">
          <span>{{ provider ? '编辑渠道' : '添加渠道' }}</span>
          <n-tag size="small" :bordered="false" type="info">{{ definition?.label ?? form.type }}</n-tag>
          <span v-if="dirty" class="unsaved-dot" title="存在未保存修改">未保存</span>
        </div>
      </template>

      <n-form
        v-if="form"
        class="compact-form"
        :model="form"
        :show-feedback="false"
        :disabled="closeBlocked"
        label-placement="top"
        autocomplete="off"
        @submit.prevent="save"
      >
        <n-tabs v-model:value="activeTab" type="line" :animated="false" class="config-tabs">
          <n-tab-pane name="connection" tab="连接" display-directive="show">
            <div class="form-grid">
              <n-form-item>
                <template #label>名称<span class="required-mark">*</span></template>
                <n-input v-model:value="form.name" :maxlength="80" placeholder="如 主力渠道" :input-props="{ autocomplete: 'off', 'aria-label': '渠道名称', 'aria-required': true }" />
              </n-form-item>
              <n-form-item>
                <template #label>类型<span class="required-mark">*</span></template>
                <n-select :value="form.type" :options="typeOptions" :disabled="!!provider" placeholder="选择渠道类型" aria-label="渠道类型" aria-required="true" @update:value="reset" />
              </n-form-item>
              <n-form-item label="地址标识">
                <n-input v-model:value="form.slug" :maxlength="32" placeholder="可选，独立入口 /p/{标识}/v1" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
              <n-form-item label="启用状态">
                <div class="drawer-inline-switch">
                  <n-switch v-model:value="form.enabled" aria-label="渠道启用开关" />
                  <span class="muted">{{ form.enabled ? '保存后立即参与路由' : '保存为停用状态' }}</span>
                </div>
              </n-form-item>
              <n-form-item class="span-2">
                <template #label>上游地址<span class="required-mark">*</span></template>
                <n-select v-if="baseUrlOptions" :value="form.baseUrl" :options="baseUrlOptions" placeholder="选择 API 入口" aria-label="上游地址" aria-required="true" @update:value="updateBaseUrl" />
                <n-input v-else v-model:value="form.baseUrl" placeholder="如 https://api.example.com/v1" :input-props="{ autocomplete: 'off', 'aria-label': '上游地址', 'aria-required': true }" />
              </n-form-item>
              <component :is="activeCredentialForm" v-if="inlineCredentials" :form="form" :key-required="inlineKeyRequired" />
              <n-form-item label="出站代理" class="span-2">
                <n-input v-model:value="form.proxy" placeholder="可选，如 http://127.0.0.1:7890" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
            </div>

            <div v-if="provider && liveQuota?.kind === 'cloudflare'" class="quota-inspector-panel">
              <div class="quota-panel-head">
                <div class="quota-panel-badges">
                  <strong>免费 Neurons</strong>
                  <n-tag size="small" :bordered="false" :type="liveQuota.plan === 'paid' ? 'warning' : 'default'">
                    {{ cloudflarePlanLabel(liveQuota.plan) }}
                  </n-tag>
                  <span class="muted">{{ cloudflareQuotaSource(liveQuota.source) }}</span>
                </div>
                <n-button size="small" secondary :loading="quotaBusy" :disabled="dirty || !provider.apiKeySet" @click="checkQuota">
                  <template #icon><n-icon :component="Refresh" /></template>检测套餐与余量
                </n-button>
              </div>
              <div class="quota-panel-metrics">
                <div>
                  <span class="muted">{{ liveQuota.source === 'local' ? '本站估算免费余量' : '免费余量参考' }}</span>
                  <strong>{{ number(liveQuota.remainingNeurons) }} / {{ number(liveQuota.freeLimit) }} Neurons</strong>
                </div>
                <div>
                  <span class="muted">用量参考 · 本站 {{ number(liveQuota.requestsToday) }} 次请求</span>
                  <strong>{{ number(liveQuota.usedNeurons) }} Neurons</strong>
                </div>
                <div>
                  <span class="muted">下次重置（00:00 UTC）</span>
                  <strong>{{ shortDate(liveQuota.resetAt) }}</strong>
                </div>
              </div>
              <p class="field-note">
                最近检测：{{ liveQuota.checkedAt ? date(liveQuota.checkedAt) : '未检测' }}。
                <span v-if="liveQuota.plan === 'permission_required'">查订阅需 <code>Billing Read</code>。</span>
                <span v-if="liveQuota.analyticsPermissionMissing">读取账号用量需 <code>Account Analytics Read</code>；也可能是上游分析查询不可用。</span>
                <span v-if="liveQuota.source === 'cloudflare'">用量取账号快照与本站估算的较高值，可能滞后。</span>
                <span v-if="liveQuota.plan === 'paid'">超出免费额度可能计费。</span>
                <span v-else>只想免费使用，请在 Cloudflare 确认 Workers Free。</span>
              </p>
            </div>

            <div v-else-if="provider && liveQuota?.kind === 'zai_coding'" class="quota-inspector-panel">
              <div class="quota-panel-head">
                <div class="quota-panel-badges">
                  <strong>Coding Plan 积分</strong>
                  <n-tag size="small" :bordered="false">本站估算</n-tag>
                  <span class="muted">{{ liveQuota.tier ? '手选 ' + liveQuota.tierLabel : '未指定档位' }}</span>
                </div>
                <n-button size="small" secondary :loading="quotaBusy" :disabled="dirty || !provider.apiKeySet" @click="checkQuota">
                  <template #icon><n-icon :component="Refresh" /></template>校验模型接口
                </n-button>
              </div>
              <div class="quota-panel-metrics">
                <div>
                  <span class="muted">近 5 小时估用</span>
                  <strong>{{ number(liveQuota.used5h) }} 积分</strong>
                </div>
                <div>
                  <span class="muted">滚动近 7 天估用</span>
                  <strong>{{ number(liveQuota.used7d) }} 积分</strong>
                </div>
                <div>
                  <span class="muted">上游套餐与余量</span>
                  <strong>未获取</strong>
                </div>
              </div>
              <p v-if="liveQuota.limit5h != null" class="field-note">
                5 小时本站参考余量：{{ number(liveQuota.remaining5h) }} / {{ number(liveQuota.limit5h) }} 积分。
                <span v-if="liveQuota.limit7d != null">手选档位周上限：{{ number(liveQuota.limit7d) }} 积分。</span>
              </p>
              <p class="field-note">
                滚动近 7 天不是官方订阅周，本站也未计入其他客户端的消耗。
                <a :href="codingPlanUsageUrl(provider.baseUrl)" target="_blank" rel="noopener noreferrer">上游控制台</a>
              </p>
            </div>
          </n-tab-pane>

          <n-tab-pane name="routing" tab="调度" display-directive="show">
            <div class="form-grid">
              <n-form-item label="优先级">
                <n-input-number v-model:value="form.priority" :min="0" :max="1000" placeholder="0-1000，数值越小越优先" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
              <n-form-item label="总超时（ms）">
                <n-input-number v-model:value="form.timeoutMs" :min="1000" :max="900000" :step="1000" placeholder="默认 600000" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
              <n-form-item label="响应头超时（ms）">
                <n-input-number v-model:value="form.headerTimeoutMs" :min="500" :max="300000" placeholder="等待响应头超时毫秒数" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
              <n-form-item label="首字超时（ms）">
                <n-input-number v-model:value="form.firstTokenTimeoutMs" :min="500" :max="900000" placeholder="流式首字超时毫秒数" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
              <n-form-item label="流式空闲超时（ms）">
                <n-input-number v-model:value="form.idleTimeoutMs" :min="500" :max="300000" placeholder="流式分片间隔超时毫秒数" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
              <n-form-item label="失败后切换渠道">
                <div class="drawer-inline-switch">
                  <n-switch v-model:value="form.failover" aria-label="失败后切换渠道" />
                  <span class="muted">首包返回前失败自动尝试下一渠道</span>
                </div>
              </n-form-item>

              <div class="form-section-title">熔断保护策略</div>
              <n-form-item label="连续失败阈值">
                <n-input-number v-model:value="form.failureThreshold" :min="1" :max="20" placeholder="连续失败几次触发冷却" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
              <n-form-item label="冷却时间（ms）">
                <n-input-number v-model:value="form.cooldownMs" :min="1000" :max="3600000" placeholder="熔断冷却持续毫秒数" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
            </div>
          </n-tab-pane>

          <n-tab-pane v-if="!inlineCredentials" name="credentials" tab="凭据" display-directive="show">
            <component :is="activeCredentialForm" :form="form" />
            <div v-if="capabilities?.refresh && provider" class="credential-status">
              <span>到期 {{ date(form.expiresAt) }}</span>
              <span>续期 {{ date(form.lastRefreshAt) }}</span>
              <span v-if="form.lastRefreshAt">{{ form.lastRefreshOk ? '续期成功' : form.lastRefreshError || '续期失败' }}</span>
              <n-button size="small" :loading="busy" :disabled="dirty || !form.refreshTokenSet" @click="refreshToken">立即续期</n-button>
            </div>
          </n-tab-pane>

          <n-tab-pane name="models" :tab="`模型 (${form.models.length})`" display-directive="show">
            <div class="model-editor">
              <div class="model-editor-bar">
                <n-input
                  v-if="form.models.length > 4"
                  v-model:value="modelSearch"
                  size="small"
                  clearable
                  placeholder="过滤当前已配置模型…"
                  class="model-filter-input"
                  :input-props="{ autocomplete: 'off', 'aria-label': '过滤已配置模型' }"
                >
                  <template #prefix><n-icon :component="Search" /></template>
                </n-input>
                <div class="row-actions model-bar-actions">
                  <n-button size="small" secondary @click="addBlankModel">
                    <template #icon><n-icon :component="Plus" /></template>添加模型
                  </n-button>
                  <n-button v-if="capabilities?.discover && provider" size="small" type="primary" ghost :loading="busy" @click="loadModels">
                    {{ form.type === 'openrouter' ? '获取免费模型' : '获取模型' }}
                  </n-button>
                </div>
              </div>

              <div v-if="catalogOptions.length" class="row-actions model-catalog">
                <n-select
                  v-model:value="selectedModels"
                  :options="catalogOptions"
                  multiple
                  filterable
                  size="small"
                  placeholder="选择要导入的模型"
                  aria-label="选择要导入的模型"
                />
                <n-button size="small" type="primary" :disabled="!selectedModels.length" @click="importModels">添加所选</n-button>
              </div>

              <n-table size="small" :single-line="false" class="model-mapping-table">
                <thead>
                  <tr>
                    <th>对外模型 ID</th>
                    <th>上游模型名</th>
                    <th class="action-cell">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="entry in filteredModelEntries" :key="entry.realIndex">
                    <td>
                      <n-input
                        v-model:value="entry.model.id"
                        size="small"
                        placeholder="对外暴露的模型 ID"
                        :input-props="{ autocomplete: 'off', 'aria-label': `模型 ID ${entry.realIndex + 1}` }"
                      />
                    </td>
                    <td>
                      <n-input
                        v-model:value="entry.model.upstream"
                        size="small"
                        placeholder="上游实际模型名"
                        :input-props="{ autocomplete: 'off', 'aria-label': `上游模型 ${entry.realIndex + 1}` }"
                      />
                    </td>
                    <td>
                      <n-button quaternary size="small" type="error" aria-label="删除模型" @click="form.models.splice(entry.realIndex, 1)">
                        <template #icon><n-icon :component="Trash" /></template>
                      </n-button>
                    </td>
                  </tr>
                  <tr v-if="!filteredModelEntries.length">
                    <td colspan="3" class="muted empty-td">{{ form.models.length ? '无匹配的模型映射' : '尚未配置模型映射，点击上方「添加模型」或「获取模型」' }}</td>
                  </tr>
                </tbody>
              </n-table>
            </div>
          </n-tab-pane>
        </n-tabs>
      </n-form>

      <template #footer>
        <n-button
          tag="a"
          text
          type="primary"
          class="channel-guide-entry"
          :href="channelGuideHref(form.type)"
          target="_blank"
          rel="noopener noreferrer"
          title="在新标签页打开渠道接入指南"
        >
          凭据与模型<template #icon><n-icon :component="ArrowUpRight" /></template>
        </n-button>
        <n-button :disabled="busy" @click="requestClose">取消</n-button>
        <n-button type="primary" :loading="busy" @click="save">保存</n-button>
      </template>
    </n-drawer-content>
  </n-drawer>
  <ProviderDisableConfirm v-model:provider-id="disableProviderId" save-changes @confirm="confirmDisable" />
</template>
