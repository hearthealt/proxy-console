<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NDrawer, NDrawerContent, NForm, NFormItem, NInput, NInputNumber, NSelect, NButton, NTable, NIcon, NTabs, NTabPane, NSwitch, useMessage } from 'naive-ui'
import { Plus, Trash } from '@vicons/tabler'
import { createProvider, updateProvider, discoverModels, refreshProvider } from '@/api/providers'
import { date } from '@/utils/format'
import type { Bootstrap, Provider, ProviderType } from '@/types'
import { providerForms } from '@/providers'
import { useUnsaved } from '@/composables/useUnsaved'

const props = defineProps<{ show: boolean; provider: Provider | null; types: Bootstrap['types'] }>()
const emit = defineEmits<{ 'update:show': [boolean]; saved: [] }>()
const message = useMessage(), form = ref<Provider>({ id: '', slug: '', name: '', type: 'workbuddy', enabled: false, priority: 10, baseUrl: '', proxy: '', timeoutMs: 600000, models: [] }), busy = ref(false)
const typeOptions = computed(() => props.types.map(t => ({ label: t.label, value: t.type })))
const activeTab = ref('connection')
const capabilities = computed(() => props.types.find(t => t.type === form.value.type)?.capabilities)
const activeCredentialForm = computed(() => providerForms[form.value.type])
const { markSaved, requestClose, dirty } = useUnsaved(() => JSON.stringify(form.value), () => busy.value, () => emit('update:show', false))
function reset(type: ProviderType) {
  const defaults = props.types.find(t => t.type === type)?.defaults
  if (defaults) form.value = { ...JSON.parse(JSON.stringify(defaults)), id: '', accessToken: '', refreshToken: '', apiKey: '' }
}
watch(() => props.show, value => {
  if (!value) return
  activeTab.value = 'connection'
  if (props.provider) form.value = { ...JSON.parse(JSON.stringify(props.provider)), accessToken: '', refreshToken: '', apiKey: '' }
  else reset('workbuddy')
  markSaved()
}, { immediate: true })
async function save() {
  if (!form.value || busy.value) return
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
  } catch (e) { message.error((e as Error).message) }
  finally { busy.value = false }
}
async function refreshToken() {
  if (!props.provider || busy.value) return
  busy.value = true
  try {
    const fresh = await refreshProvider(props.provider.id)
    Object.assign(form.value, { expiresAt: fresh.expiresAt, lastRefreshAt: fresh.lastRefreshAt, lastRefreshOk: fresh.lastRefreshOk, lastRefreshError: fresh.lastRefreshError })
    markSaved(); emit('saved'); message.success('凭据已续期')
  } catch (e) { message.error((e as Error).message) }
  finally { busy.value = false }
}
async function loadModels() {
  if (!props.provider || !form.value) return
  busy.value = true
  try {
    const result = await discoverModels(props.provider.id)
    const seen = new Set(form.value.models.map(m => m.id))
    for (const id of result.models) if (!seen.has(id)) form.value.models.push({ id, upstream: id })
    message.success('已获取，保存后生效')
  } catch (e) { message.error((e as Error).message) }
  finally { busy.value = false }
}
</script>

<template>
  <n-drawer :show="show" :width="600" :auto-focus="true" :mask-closable="!busy" :close-on-esc="!busy" @update:show="!$event && requestClose()">
    <n-drawer-content :title="provider ? '编辑渠道' : '添加渠道'" :closable="!busy" :native-scrollbar="false">
      <n-form class="compact-form" v-if="form" :model="form" :show-feedback="false" :disabled="busy" label-placement="top" autocomplete="off" @submit.prevent="save">
        <n-tabs v-model:value="activeTab" type="line" :animated="false" class="config-tabs">
          <n-tab-pane name="connection" tab="连接" display-directive="show">
            <div class="form-grid">
              <n-form-item>
                <template #label>名称<span class="required-mark">*</span></template>
                <n-input v-model:value="form.name" :maxlength="80" placeholder="如 主力 WorkBuddy" :input-props="{ autocomplete: 'off', 'aria-label': '渠道名称', 'aria-required': true }" />
              </n-form-item>
              <n-form-item>
                <template #label>类型<span class="required-mark">*</span></template>
                <n-select :value="form.type" :options="typeOptions" :disabled="!!provider" placeholder="选择渠道类型" aria-label="渠道类型" aria-required="true" @update:value="reset" />
              </n-form-item>
              <n-form-item label="地址标识" class="span-2">
                <n-input v-model:value="form.slug" :maxlength="32" placeholder="可选，用于独立入口 /p/{标识}/v1，留空自动生成" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
              <n-form-item class="span-2">
                <template #label>上游地址<span class="required-mark">*</span></template>
                <n-input v-model:value="form.baseUrl" placeholder="如 https://api.example.com/v1" :input-props="{ autocomplete: 'off', 'aria-label': '上游地址', 'aria-required': true }" />
              </n-form-item>
              <n-form-item label="出站代理" class="span-2">
                <n-input v-model:value="form.proxy" placeholder="可选，如 http://127.0.0.1:7890" :input-props="{ autocomplete: 'off' }" />
              </n-form-item>
            </div>
          </n-tab-pane>
          <n-tab-pane name="routing" tab="调度" display-directive="show">
            <div class="form-grid">
              <n-form-item label="优先级"><n-input-number v-model:value="form.priority" :min="0" :max="1000" placeholder="0-1000，数值越小越优先" :input-props="{ autocomplete: 'off' }" /></n-form-item>
              <n-form-item label="总超时（ms）"><n-input-number v-model:value="form.timeoutMs" :min="1000" :max="900000" :step="1000" placeholder="默认 600000" :input-props="{ autocomplete: 'off' }" /></n-form-item>
              <n-form-item label="响应头超时（ms）"><n-input-number v-model:value="form.headerTimeoutMs" :min="500" :max="300000" placeholder="等待响应头超时毫秒数" :input-props="{ autocomplete: 'off' }" /></n-form-item>
              <n-form-item label="首字超时（ms）"><n-input-number v-model:value="form.firstTokenTimeoutMs" :min="500" :max="900000" placeholder="流式首字超时毫秒数" :input-props="{ autocomplete: 'off' }" /></n-form-item>
              <n-form-item label="流式空闲超时（ms）"><n-input-number v-model:value="form.idleTimeoutMs" :min="500" :max="300000" placeholder="流式分片间隔超时毫秒数" :input-props="{ autocomplete: 'off' }" /></n-form-item>
              <n-form-item label="失败后切换渠道"><n-switch v-model:value="form.failover" aria-label="失败后切换渠道" /></n-form-item>

              <div class="form-section-title">熔断策略</div>
              <n-form-item label="连续失败阈值"><n-input-number v-model:value="form.failureThreshold" :min="1" :max="20" placeholder="连续失败几次触发冷却" :input-props="{ autocomplete: 'off' }" /></n-form-item>
              <n-form-item label="冷却时间（ms）"><n-input-number v-model:value="form.cooldownMs" :min="1000" :max="3600000" placeholder="熔断冷却持续毫秒数" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            </div>
          </n-tab-pane>
          <n-tab-pane name="credentials" tab="凭据" display-directive="show">
            <component :is="activeCredentialForm" :form="form" />
            <div v-if="capabilities?.refresh && provider" class="credential-status">
              <span>到期 {{ date(form.expiresAt) }}</span><span>续期 {{ date(form.lastRefreshAt) }}</span>
              <span v-if="form.lastRefreshAt">{{ form.lastRefreshOk ? '续期成功' : form.lastRefreshError || '续期失败' }}</span>
              <n-button size="small" :loading="busy" :disabled="dirty || !form.refreshTokenSet" @click="refreshToken">立即续期</n-button>
            </div>
          </n-tab-pane>
          <n-tab-pane name="models" tab="模型" display-directive="show">
            <div class="model-editor">
              <n-table size="small" :single-line="false">
                <thead><tr><th>对外模型 ID</th><th>上游模型名</th><th class="action-cell">操作</th></tr></thead>
                <tbody><tr v-for="(model, i) in form.models" :key="i">
                  <td><n-input v-model:value="model.id" size="small" placeholder="对外暴露的模型 ID" :input-props="{ autocomplete: 'off', 'aria-label': `模型 ID ${i + 1}` }" /></td>
                  <td><n-input v-model:value="model.upstream" size="small" placeholder="上游实际模型名" :input-props="{ autocomplete: 'off', 'aria-label': `上游模型 ${i + 1}` }" /></td>
                  <td><n-button quaternary size="small" aria-label="删除模型" @click="form.models.splice(i, 1)"><template #icon><n-icon :component="Trash" /></template></n-button></td>
                </tr></tbody>
              </n-table>
              <div class="row-actions">
                <n-button size="small" secondary @click="form.models.push({ id: '', upstream: '' })"><template #icon><n-icon :component="Plus" /></template>添加模型</n-button>
                <n-button v-if="capabilities?.discover && provider" size="small" :loading="busy" @click="loadModels">获取免费模型</n-button>
              </div>
            </div>
          </n-tab-pane>
        </n-tabs>
      </n-form>
      <template #footer><n-button :disabled="busy" @click="requestClose">取消</n-button><n-button type="primary" :loading="busy" @click="save">保存</n-button></template>
    </n-drawer-content>
  </n-drawer>
</template>
