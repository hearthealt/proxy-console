<script setup lang="ts">
import { defineAsyncComponent, onMounted, onUnmounted, ref } from 'vue'
import { NSpin, NForm, NFormItem, NInput, NButton, useMessage } from 'naive-ui'
import { useSessionStore } from '@/store/session'
import brandMark from '@/assets/icons/model-station.svg'

const Console = defineAsyncComponent(() => import('@/layouts/ConsoleLayout.vue'))
const message = useMessage()
const session = useSessionStore()
const { ready, authenticated, initialized, canSetup, busy, connectionFailed } = session
const password = ref(''), setupToken = ref('')
async function loadSession() {
  try {
    await session.loadSession()
    if (!initialized.value && !canSetup.value) message.warning('首次设置请在本机打开')
  } catch (e) { message.error((e as Error).message) }
}
async function login() {
  if (!password.value || busy.value || (!initialized.value && (!canSetup.value || !setupToken.value.trim()))) return
  try {
    await session.login(password.value, setupToken.value.trim())
    password.value = ''; setupToken.value = ''
    message.success('已登录')
  } catch (e) { message.error((e as Error).message) }
}
function expired() { session.clearSession(); password.value = ''; setupToken.value = '' }
onMounted(() => { loadSession(); window.addEventListener('session-expired', expired) })
onUnmounted(() => window.removeEventListener('session-expired', expired))
</script>

<template>
  <div v-if="!ready" class="loading"><n-spin size="small" /></div>
  <Console v-else-if="authenticated" @logout="authenticated = false" />
  <main v-else class="login-screen">
    <n-form class="login-form" :show-feedback="false" :model="{ password }" autocomplete="on" @submit.prevent="login">
      <div class="login-mast"><h1 class="brand"><img class="brand-mark" :src="brandMark" alt="" width="32" height="32" /><span>模型驿站</span></h1></div>
      <div class="login-fields">
        <input class="visually-hidden" type="text" name="username" autocomplete="username" value="admin" readonly tabindex="-1" aria-label="管理员账号" />
        <n-form-item label="管理密码" required>
          <n-input v-model:value="password" type="password" show-password-on="click" :placeholder="initialized ? '输入管理密码' : '请设置至少 10 位管理密码'" :input-props="{ name: 'password', autocomplete: initialized ? 'current-password' : 'new-password', 'aria-label': '管理密码', 'aria-required': true }" @keydown.enter.prevent="login" />
        </n-form-item>
        <n-form-item v-if="!initialized && canSetup" label="初始化码" required>
          <n-input v-model:value="setupToken" type="password" show-password-on="click" placeholder="本机服务终端显示的初始化码" :maxlength="128" :input-props="{ name: 'setup-code', autocomplete: 'one-time-code', 'aria-label': '初始化码', 'aria-required': true }" />
        </n-form-item>
        <n-button block type="primary" attr-type="submit" :loading="busy" :disabled="!password || (!initialized && (!canSetup || !setupToken.trim()))">{{ initialized ? '登录' : '设置密码' }}</n-button>
        <n-button v-if="connectionFailed" text @click="loadSession">重新连接</n-button>
      </div>
    </n-form>
  </main>
</template>
