<script setup lang="ts">
import { NFormItem, NInput, NDatePicker, NCollapse, NCollapseItem } from 'naive-ui'
import type { Provider } from '@/types'
defineProps<{ form: Provider }>()
</script>

<template>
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
</template>
