<script setup lang="ts">
import { computed } from 'vue'
import { NFormItem, NInput, NSelect } from 'naive-ui'
import type { Provider } from '@/types'

const props = defineProps<{ form: Provider; keyRequired: boolean }>()

const isCodingEndpoint = computed(() => Boolean(props.form.baseUrl?.includes('/api/coding/') || props.form.codingPlanTier))

const tierOptions = [
  { label: '未指定规格（仅统计消耗积分）', value: '' },
  { label: 'Lite 轻量版（2,000 / 5h · 10,000 / 周）', value: 'lite' },
  { label: 'Pro 专业版（12,000 / 5h · 60,000 / 周）', value: 'pro' },
  { label: 'Max 旗舰版（28,000 / 5h · 140,000 / 周）', value: 'max' },
]
</script>

<template>
  <n-form-item class="span-2">
    <template #label>上游 API Key<span v-if="keyRequired" class="required-mark">*</span></template>
    <n-input
      v-model:value="form.apiKey"
      type="password"
      show-password-on="click"
      :placeholder="form.apiKeySet && !keyRequired ? '已保存，留空保留' : '填写对应平台的 API Key'"
      :input-props="{ autocomplete: 'new-password', 'aria-label': '上游 API Key', 'aria-required': keyRequired }"
    />
  </n-form-item>
  <n-form-item v-if="isCodingEndpoint" label="Coding Plan 档位（仅用于本站估算）" class="span-2">
    <n-select
      :value="form.codingPlanTier || ''"
      :options="tierOptions"
      aria-label="Coding Plan 套餐规格"
      @update:value="v => { form.codingPlanTier = v }"
    />
  </n-form-item>
</template>
