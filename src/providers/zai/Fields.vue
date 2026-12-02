<script setup lang="ts">
import { NFormItem, NInput } from 'naive-ui'
import type { Provider } from '@/types'

defineProps<{ form: Provider; keyRequired: boolean }>()
</script>

<template>
  <n-form-item class="span-2">
    <template #label>上游 API Key<span v-if="keyRequired" class="required-mark">*</span></template>
    <n-input v-model:value="form.apiKey" type="password" show-password-on="click"
      :placeholder="form.apiKeySet && !keyRequired ? '已保存，留空保留' : '填写对应平台的 API Key'"
      :input-props="{ autocomplete: 'new-password', 'aria-label': '上游 API Key', 'aria-required': keyRequired }" />
  </n-form-item>
</template>
