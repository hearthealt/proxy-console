<script setup lang="ts">
import { NFormItem, NInput, NInputNumber, NSwitch, NCollapse, NCollapseItem } from 'naive-ui'
import type { Provider } from '@/types'

defineProps<{ form: Provider }>()
</script>

<template>
  <div class="form-grid">
    <n-form-item label="Cookie" class="span-2" required>
      <n-input v-model:value="form.cookie" type="textarea" :autosize="{ minRows: 3, maxRows: 8 }"
        :placeholder="form.cookieSet ? '已保存，留空保留' : '填入获准接入的桌面版 Cookie，不粘贴 cURL'"
        :input-props="{ autocomplete: 'off', spellcheck: 'false', 'aria-label': '豆包桌面版 Cookie' }" />
    </n-form-item>
    <n-form-item label="Bot ID" required><n-input v-model:value="form.botId" :input-props="{ autocomplete: 'off' }" /></n-form-item>
    <n-form-item label="深度思考"><n-switch v-model:value="form.deepThink" aria-label="深度思考" /></n-form-item>
  </div>
  <n-collapse class="advanced-fields">
    <n-collapse-item title="客户端参数" name="client">
      <div class="form-grid">
        <n-form-item label="Device ID"><n-input v-model:value="form.deviceId" :input-props="{ autocomplete: 'off' }" /></n-form-item>
        <n-form-item label="Web ID"><n-input v-model:value="form.webId" :input-props="{ autocomplete: 'off' }" /></n-form-item>
        <n-form-item label="FP" class="span-2"><n-input v-model:value="form.fp" :input-props="{ autocomplete: 'off' }" /></n-form-item>
        <n-form-item label="Chromium 版本"><n-input v-model:value="form.chromiumVersion" :input-props="{ autocomplete: 'off' }" /></n-form-item>
        <n-form-item label="客户端版本"><n-input v-model:value="form.pcVersion" :input-props="{ autocomplete: 'off' }" /></n-form-item>
        <n-form-item label="Version Code"><n-input-number v-model:value="form.versionCode" :min="1" :max="99999999" :show-button="false" /></n-form-item>
        <n-form-item label="Runtime 版本"><n-input v-model:value="form.runtimeVersion" :input-props="{ autocomplete: 'off' }" /></n-form-item>
      </div>
    </n-collapse-item>
  </n-collapse>
</template>
