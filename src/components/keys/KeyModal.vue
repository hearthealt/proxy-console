<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NModal, NCard, NForm, NFormItem, NInput, NInputNumber, NDatePicker, NSelect, NButton, NPopconfirm, NTabs, NTabPane, useMessage } from 'naive-ui'
import { copy } from '@/utils/clipboard'
import { createKey, updateKey, rotateKey } from '@/api/keys'
import type { ApiKey, Provider } from '@/types'
import { useUnsaved } from '@/composables/useUnsaved'

const props = defineProps<{ show: boolean; item: ApiKey | null; providers: Provider[] }>()
const emit = defineEmits<{ 'update:show': [boolean]; saved: [] }>()
const message = useMessage(), busy = ref(false), secret = ref('')
const defaults = () => ({ name: '', providerIds: [] as string[], modelAllowlist: [] as string[], expiresAt: null as number | null, rpm: 0, requestLimit: 0, concurrency: 0, dailyRequests: 0, monthlyRequests: 0, dailyTokens: 0, monthlyTokens: 0, dailyBudget: 0, monthlyBudget: 0 })
const form = ref(defaults()), tab = ref('access')
const modelOptions = computed(() => [...new Set(props.providers.filter(p => form.value.providerIds.includes(p.id)).flatMap(p => p.models.map(m => m.id)))].map(id => ({ label: id, value: id })))
const unsaved = useUnsaved(() => secret.value ? '' : JSON.stringify(form.value), () => busy.value || Boolean(secret.value), () => emit('update:show', false))
watch(() => props.show, value => {
  if (!value) { secret.value = ''; return }
  form.value = Object.fromEntries(Object.entries(defaults()).map(([key, fallback]) => [key, props.item ? (props.item[key as keyof ApiKey] ?? fallback) : key === 'providerIds' ? props.providers.map(p => p.id) : fallback])) as ReturnType<typeof defaults>
  form.value = structuredClone(JSON.parse(JSON.stringify(form.value)))
  tab.value = 'access'; unsaved.markSaved()
}, { immediate: true })
async function save() {
  if (busy.value) return
  busy.value = true
  try {
    const result = props.item ? await updateKey(props.item.id, form.value) : await createKey(form.value)
    unsaved.markSaved()
    emit('saved')
    if (result.secret) { secret.value = result.secret; message.success('密钥已生成，请保存') }
    else { message.success('已保存'); emit('update:show', false) }
  } catch (e) { message.error((e as Error).message) }
  finally { busy.value = false }
}
async function copyKey() {
  try { await copy(secret.value); message.success('已复制') } catch (e) { message.error((e as Error).message) }
}
async function rotate() {
  if (busy.value || !props.item || unsaved.dirty.value) return
  busy.value = true
  try {
    const result = await rotateKey(props.item.id)
    secret.value = result.secret || ''; unsaved.markSaved(); emit('saved')
    message.success('密钥已轮换，旧密钥已失效')
  } catch (e) { message.error((e as Error).message) }
  finally { busy.value = false }
}
</script>

<template>
  <n-modal :show="show" :mask-closable="!secret && !busy" :close-on-esc="!secret && !busy" @update:show="!$event && unsaved.requestClose()">
    <n-card class="key-modal" :bordered="false" role="dialog" aria-labelledby="key-dialog-title" :closable="!secret && !busy" @close="unsaved.requestClose">
      <template #header><h2 id="key-dialog-title" class="modal-title">{{ secret ? 'API Key 已生成' : item ? '编辑 API Key' : '生成 API Key' }}</h2></template>
      <template v-if="secret">
        <p class="important-copy">密钥仅显示一次，关闭前请复制保存。</p>
        <n-form-item label="生成的密钥" :show-feedback="false">
          <n-input :value="secret" type="textarea" readonly :autosize="{ minRows: 2, maxRows: 4 }" :input-props="{ autocomplete: 'off', 'aria-label': '生成的 API Key' }" />
        </n-form-item>
        <div class="modal-actions"><n-button @click="emit('update:show', false)">已保存</n-button><n-button type="primary" @click="copyKey">复制密钥</n-button></div>
      </template>
      <template v-else>
        <n-form class="compact-form" :model="form" :show-feedback="false" :disabled="busy" label-placement="top" autocomplete="off" @submit.prevent="save">
          <n-tabs v-model:value="tab" class="config-tabs" type="line" :animated="false"><n-tab-pane name="access" tab="权限" display-directive="show"><div class="form-grid">
            <n-form-item class="span-2"><template #label>名称<span class="required-mark">*</span></template><n-input v-model:value="form.name" :maxlength="80" placeholder="如 桌面客户端" :input-props="{ autocomplete: 'off', 'aria-label': '密钥名称', 'aria-required': true }" /></n-form-item>
            <n-form-item class="span-2"><template #label>可用渠道<span v-if="item?.enabled !== false" class="required-mark">*</span></template><n-select v-model:value="form.providerIds" multiple placeholder="选择允许访问的渠道" aria-label="可用渠道" :aria-required="item?.enabled !== false" :options="providers.map(p => ({ label: p.name, value: p.id }))" /></n-form-item>
            <n-form-item label="模型白名单" class="span-2"><n-select v-model:value="form.modelAllowlist" multiple filterable tag :options="modelOptions" placeholder="留空允许全部模型" /></n-form-item>
            <n-form-item label="到期时间" class="span-2"><n-date-picker v-model:value="form.expiresAt" type="datetime" clearable placeholder="留空表示永不过期" style="width: 100%" /></n-form-item>
            <n-form-item label="每分钟请求上限"><n-input-number v-model:value="form.rpm" :min="0" :max="100000" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            <n-form-item label="总请求上限"><n-input-number v-model:value="form.requestLimit" :min="0" :max="1000000000" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            <n-form-item label="并发上限"><n-input-number v-model:value="form.concurrency" :min="0" :max="1000" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
          </div></n-tab-pane><n-tab-pane name="quota" tab="配额" display-directive="show"><div class="form-grid">
            <n-form-item label="每日请求"><n-input-number v-model:value="form.dailyRequests" :min="0" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            <n-form-item label="每月请求"><n-input-number v-model:value="form.monthlyRequests" :min="0" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            <n-form-item label="每日 Tokens"><n-input-number v-model:value="form.dailyTokens" :min="0" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            <n-form-item label="每月 Tokens"><n-input-number v-model:value="form.monthlyTokens" :min="0" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            <n-form-item label="每日费用（USD）"><n-input-number v-model:value="form.dailyBudget" :min="0" :precision="5" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            <n-form-item label="每月费用（USD）"><n-input-number v-model:value="form.monthlyBudget" :min="0" :precision="5" placeholder="0 表示不限" :input-props="{ autocomplete: 'off' }" /></n-form-item>
          </div><p class="field-note">北京时间结算；按上游实际用量核算。Token / 费用限额逐次检查，单次可能超额，缺失用量后暂停调用。</p>
          <div v-if="item?.usage" class="quota-current"><span>今日 {{ item.usage.daily.requests }} 请求 · {{ item.usage.daily.tokens }} Tokens · ${{ item.usage.daily.cost.toFixed(5) }}</span><span>本月 {{ item.usage.monthly.requests }} 请求 · {{ item.usage.monthly.tokens }} Tokens · ${{ item.usage.monthly.cost.toFixed(5) }}</span><span v-if="item.usage.daily.unknownCost || item.usage.daily.unknownTokens">今日有未知用量</span></div>
          </n-tab-pane></n-tabs>
          <div class="modal-actions key-editor-actions"><n-popconfirm v-if="item" @positive-click="rotate"><template #trigger><n-button quaternary type="warning" :disabled="busy || unsaved.dirty.value" class="rotate-key-button">轮换密钥</n-button></template>旧密钥立即失效，权限和已用额度保留。</n-popconfirm><n-button :disabled="busy" @click="unsaved.requestClose">取消</n-button><n-button type="primary" :loading="busy" :disabled="!form.name || (!form.providerIds.length && item?.enabled !== false)" @click="save">{{ item ? '保存' : '生成密钥' }}</n-button></div>
        </n-form>
      </template>
    </n-card>
  </n-modal>
</template>

<style scoped>
.key-editor-actions { flex-wrap: wrap; }
.rotate-key-button { margin-right: auto; }
</style>
