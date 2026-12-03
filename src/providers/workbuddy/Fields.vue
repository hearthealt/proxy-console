<script setup lang="ts">
import { ref } from 'vue'
import { NButton, NCard, NFormItem, NInput, NDatePicker, NCollapse, NCollapseItem, NModal, useMessage } from 'naive-ui'
import type { Provider } from '@/types'
import { parseWorkBuddyCredentials } from './credentials'

const props = defineProps<{ form: Provider }>()
const showImport = ref(false), accountsJson = ref(''), tokensJson = ref(''), importError = ref('')
const message = useMessage()
const jsonInputProps = { autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-required': true }

function closeImport() {
  showImport.value = false
  accountsJson.value = ''
  tokensJson.value = ''
  importError.value = ''
}

function applyImport() {
  try {
    Object.assign(props.form, parseWorkBuddyCredentials(accountsJson.value, tokensJson.value))
  } catch (error) {
    importError.value = error instanceof Error ? error.message : '导入失败'
    return
  }
  closeImport()
  message.success('已填入凭据，请保存渠道')
}
</script>

<template>
  <n-button size="small" secondary class="import-trigger" @click="showImport = true">导入凭据</n-button>
  <div class="form-grid">
    <n-form-item label="Access Token" class="span-2"><n-input v-model:value="form.accessToken" type="password" show-password-on="click" :placeholder="form.accessTokenSet ? '已保存，留空保留' : 'Access Token'" :input-props="{ autocomplete: 'new-password' }" /></n-form-item>
    <n-form-item label="Refresh Token" class="span-2"><n-input v-model:value="form.refreshToken" type="password" show-password-on="click" :placeholder="form.refreshTokenSet ? '已保存，留空保留' : '可选'" :input-props="{ autocomplete: 'new-password' }" /></n-form-item>
    <n-form-item label="用户 ID"><n-input v-model:value="form.userId" placeholder="user_id" :input-props="{ autocomplete: 'off' }" /></n-form-item>
    <n-form-item label="UIN"><n-input v-model:value="form.uin" placeholder="可选" :input-props="{ autocomplete: 'off' }" /></n-form-item>
    <n-form-item label="Token 到期时间" class="span-2"><n-date-picker v-model:value="form.expiresAt" type="datetime" clearable style="width: 100%" /></n-form-item>
  </div>
  <n-collapse class="advanced-fields"><n-collapse-item title="客户端配置" name="client">
    <div class="form-grid">
      <n-form-item label="客户端版本"><n-input v-model:value="form.clientVersion" :input-props="{ autocomplete: 'off' }" /></n-form-item>
      <n-form-item label="User-Agent"><n-input v-model:value="form.userAgent" :input-props="{ autocomplete: 'off' }" /></n-form-item>
      <n-form-item label="默认 System Prompt" class="span-2"><n-input v-model:value="form.systemPrompt" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }" :input-props="{ autocomplete: 'off' }" /></n-form-item>
    </div>
  </n-collapse-item></n-collapse>
  <n-modal :show="showImport" :mask-closable="false" @update:show="!$event && closeImport()">
    <n-card class="workbuddy-import" :bordered="false" role="dialog" aria-labelledby="workbuddy-import-title" closable @close="closeImport">
      <template #header><h2 id="workbuddy-import-title" class="modal-title">导入 WorkBuddy 凭据</h2></template>
      <form autocomplete="off" @submit.prevent="applyImport">
        <n-form-item label="账号列表 JSON" label-placement="top" required :show-feedback="false">
          <n-input v-model:value="accountsJson" type="textarea" :autosize="{ minRows: 2, maxRows: 4 }" placeholder="粘贴包含 data.accounts 的响应正文" :input-props="{ ...jsonInputProps, 'aria-label': '账号列表 JSON' }" />
        </n-form-item>
        <n-form-item label="令牌响应 JSON" label-placement="top" required :show-feedback="false">
          <n-input v-model:value="tokensJson" type="textarea" :autosize="{ minRows: 2, maxRows: 4 }" placeholder="粘贴包含 Access Token、Refresh Token 的响应正文" :input-props="{ ...jsonInputProps, 'aria-label': '令牌响应 JSON' }" />
        </n-form-item>
        <p v-if="importError" class="import-error" role="alert">{{ importError }}</p>
        <div class="modal-actions">
          <n-button @click="closeImport">取消</n-button>
          <n-button type="primary" attr-type="submit" :disabled="!accountsJson.trim() || !tokensJson.trim()">填入表单</n-button>
        </div>
      </form>
    </n-card>
  </n-modal>
</template>

<style scoped>
.import-trigger { margin-bottom: 12px; }
.workbuddy-import { width: 480px; max-width: calc(100vw - 24px); max-height: calc(100dvh - 24px); overflow: auto; }
.workbuddy-import :deep(.n-card-header) { padding: 16px 20px 8px; }
.workbuddy-import :deep(.n-card__content) { padding: 0 20px 16px; }
.workbuddy-import form .n-form-item + .n-form-item { margin-top: 12px; }
.import-error { margin: 8px 0 0; color: var(--danger); }
</style>
