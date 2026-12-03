<script setup lang="ts">
import { NFormItem, NInput, NInputNumber, NSwitch } from 'naive-ui'
import type { Provider } from '@/types'

defineProps<{ form: Provider; keyRequired: boolean }>()
</script>

<template>
  <n-form-item class="span-2">
    <template #label>Account ID<span class="required-mark">*</span></template>
    <n-input
      v-model:value="form.accountId"
      :maxlength="32"
      placeholder="Cloudflare 账户的 32 位 ID"
      :input-props="{ autocomplete: 'off', spellcheck: false, 'aria-label': 'Cloudflare Account ID', 'aria-required': true }"
    />
  </n-form-item>
  <n-form-item class="span-2">
    <template #label>API Token<span v-if="keyRequired" class="required-mark">*</span></template>
    <n-input
      v-model:value="form.apiKey"
      type="password"
      show-password-on="click"
      :placeholder="form.apiKeySet && !keyRequired ? '已保存，留空保留' : '填写 Workers AI API Token'"
      :input-props="{ autocomplete: 'new-password', 'aria-label': 'Cloudflare API Token', 'aria-required': keyRequired }"
    />
  </n-form-item>
  <n-form-item label="免费额度保护">
    <div class="drawer-inline-switch">
      <n-switch v-model:value="form.freeQuotaOnly" aria-label="Cloudflare 免费额度保护" />
      <span class="muted">达阈值后本地拦截，不保证零扣费</span>
    </div>
  </n-form-item>
  <n-form-item label="每日保护阈值（Neurons）">
    <n-input-number
      v-model:value="form.dailyNeuronLimit"
      :disabled="!form.freeQuotaOnly"
      :min="100"
      :max="100000"
      :step="500"
      placeholder="免费上限 10000"
      :input-props="{ autocomplete: 'off', 'aria-label': '每日保护阈值' }"
    />
  </n-form-item>
</template>
