<script setup lang="ts">
import { NFormItem, NInput } from 'naive-ui'
import type { Provider } from '@/types'

defineProps<{ form: Provider; keyRequired: boolean }>()
</script>

<template>
  <n-form-item class="span-2">
    <template #label>Account ID<span class="required-mark">*</span></template>
    <n-input v-model:value="form.accountId" :maxlength="32" placeholder="Cloudflare 账户的 32 位 ID"
      :input-props="{ autocomplete: 'off', spellcheck: false, 'aria-label': 'Cloudflare Account ID', 'aria-required': true }" />
  </n-form-item>
  <n-form-item class="span-2">
    <template #label>API Token<span v-if="keyRequired" class="required-mark">*</span></template>
    <n-input v-model:value="form.apiKey" type="password" show-password-on="click"
      :placeholder="form.apiKeySet && !keyRequired ? '已保存，留空保留' : '填写 Workers AI API Token'"
      :input-props="{ autocomplete: 'new-password', 'aria-label': 'Cloudflare API Token', 'aria-required': keyRequired }" />
  </n-form-item>
</template>
