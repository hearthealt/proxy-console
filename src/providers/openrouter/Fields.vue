<script setup lang="ts">
import { computed } from 'vue'
import { NFormItem, NInput, NInputNumber, NSwitch, NCollapse, NCollapseItem } from 'naive-ui'
import type { Provider } from '@/types'
const props = defineProps<{ form: Provider }>()
const candidates = computed({ get: () => (props.form.freeModels || []).join('\n'), set: value => { props.form.freeModels = value.split(/[\n,]/).map(v => v.trim()).filter(Boolean) } })
</script>

<template>
  <div class="form-grid">
    <n-form-item label="上游 API Key" class="span-2"><n-input v-model:value="form.apiKey" type="password" show-password-on="click" :placeholder="form.apiKeySet ? '已保存，留空保留' : 'sk-or-…'" :input-props="{ autocomplete: 'new-password' }" /></n-form-item>
    <n-form-item label="自动模型 ID"><n-input v-model:value="form.autoModelId" :input-props="{ autocomplete: 'off' }" /></n-form-item>
    <n-form-item label="单模型超时（ms）"><n-input-number v-model:value="form.modelTimeoutMs" :min="500" :max="300000" :step="1000" :input-props="{ autocomplete: 'off' }" /></n-form-item>
    <n-form-item label="自动获取免费模型"><n-switch v-model:value="form.fetchFreeModels" /></n-form-item>
    <n-form-item label="按延迟选择模型"><n-switch v-model:value="form.trackLatency" /></n-form-item>
    <n-form-item label="候选模型（每行一个）" class="span-2"><n-input v-model:value="candidates" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" :input-props="{ autocomplete: 'off' }" /></n-form-item>
  </div>
  <n-collapse class="advanced-fields"><n-collapse-item title="来源配置" name="source">
    <div class="form-grid">
      <n-form-item label="HTTP-Referer"><n-input v-model:value="form.referer" placeholder="可选" :input-props="{ autocomplete: 'off' }" /></n-form-item>
      <n-form-item label="应用名称"><n-input v-model:value="form.title" placeholder="可选" :input-props="{ autocomplete: 'off' }" /></n-form-item>
    </div>
  </n-collapse-item></n-collapse>
</template>
