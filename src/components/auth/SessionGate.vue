<script setup lang="ts">
import { defineAsyncComponent, onMounted, onUnmounted, ref } from 'vue'
import { NSpin, NForm, NFormItem, NInput, NButton, NIcon, useMessage } from 'naive-ui'
import { ArrowsShuffle, Bolt, ShieldCheck } from '@vicons/tabler'
import { useSessionStore } from '@/store/session'
import brandMark from '@/assets/icons/model-station.svg'

const Console = defineAsyncComponent(() => import('@/layouts/ConsoleLayout.vue'))
const message = useMessage()
const session = useSessionStore()
const { ready, authenticated, initialized, canSetup, busy, connectionFailed } = session
const password = ref('')
const setupToken = ref('')

const highlights = [
  { icon: ArrowsShuffle, title: '多源模型统一中继', desc: '通过单一 /v1 兼容端点聚合多类平台模型映射与独立渠道入口。' },
  { icon: Bolt, title: '优先级调度与故障熔断', desc: '按权重顺序择优路由，连续异常自动进入冷却窗口并平滑切流。' },
  { icon: ShieldCheck, title: '细粒度密钥配额与追踪', desc: '支持 RPM、并发、日/月预算限额及首字延迟、缓存明细实时审计。' },
]

async function loadSession() {
  try {
    await session.loadSession()
    if (!initialized.value && !canSetup.value) message.warning('首次设置请在本机打开')
  } catch (e) {
    message.error((e as Error).message)
  }
}

async function login() {
  if (!password.value || busy.value || (!initialized.value && (!canSetup.value || !setupToken.value.trim()))) return
  try {
    await session.login(password.value, setupToken.value.trim())
    password.value = ''
    setupToken.value = ''
    message.success('已登录')
  } catch (e) {
    message.error((e as Error).message)
  }
}

function expired() {
  session.clearSession()
  password.value = ''
  setupToken.value = ''
}

onMounted(() => {
  void loadSession()
  window.addEventListener('session-expired', expired)
})
onUnmounted(() => window.removeEventListener('session-expired', expired))
</script>

<template>
  <div v-if="!ready" class="loading"><n-spin size="medium" /></div>
  <Console v-else-if="authenticated" @logout="authenticated = false" />
  <main v-else class="login-screen">
    <div class="gate-container">
      <section class="gate-showcase" aria-label="产品概览">
        <div class="gate-brand">
          <img class="brand-mark" :src="brandMark" alt="" width="36" height="36" />
          <div>
            <strong class="gate-brand-name">模型驿站</strong>
            <span class="gate-brand-tag">LLM Routing &amp; Relay Control Plane</span>
          </div>
        </div>

        <div class="gate-copy">
          <h2>集中管控多源模型路由、流量配额与实时链路遥测</h2>
          <ul class="gate-feature-list">
            <li v-for="item in highlights" :key="item.title">
              <span class="gate-feature-icon" aria-hidden="true"><n-icon :component="item.icon" :size="18" /></span>
              <div>
                <strong>{{ item.title }}</strong>
                <p>{{ item.desc }}</p>
              </div>
            </li>
          </ul>
        </div>

        <div class="gate-foot-meta">
          <span>OpenAI Compatible <code>/v1</code></span>
          <span>Encrypted Snapshots</span>
        </div>
      </section>

      <section class="gate-form-pane">
        <n-form class="login-form" :show-feedback="false" :model="{ password }" autocomplete="on" @submit.prevent="login">
          <div class="login-mast">
            <h1>{{ initialized ? '解锁管理控制台' : '初始化管理员凭证' }}</h1>
            <p>{{ initialized ? '请输入管理员密码以进入网关调度中心' : '首次启动需设置至少 10 位管理密码并验证本机终端初始化码' }}</p>
          </div>
          <div class="login-fields">
            <input class="visually-hidden" type="text" name="username" autocomplete="username" value="admin" readonly tabindex="-1" aria-label="管理员账号" />
            <n-form-item label="管理密码" required>
              <n-input
                v-model:value="password"
                type="password"
                show-password-on="click"
                :placeholder="initialized ? '输入管理密码' : '请设置至少 10 位管理密码'"
                :input-props="{ name: 'password', autocomplete: initialized ? 'current-password' : 'new-password', 'aria-label': '管理密码', 'aria-required': true }"
                @keydown.enter.prevent="login"
              />
            </n-form-item>
            <n-form-item v-if="!initialized && canSetup" label="初始化码" required>
              <n-input
                v-model:value="setupToken"
                type="password"
                show-password-on="click"
                placeholder="本机服务终端显示的初始化码"
                :maxlength="128"
                :input-props="{ name: 'setup-code', autocomplete: 'one-time-code', 'aria-label': '初始化码', 'aria-required': true }"
              />
            </n-form-item>
            <n-button
              block
              type="primary"
              size="medium"
              attr-type="submit"
              class="gate-submit-btn"
              :loading="busy"
              :disabled="!password || (!initialized && (!canSetup || !setupToken.trim()))"
            >
              {{ initialized ? '进入控制台' : '完成初始化并登录' }}
            </n-button>
            <n-button v-if="connectionFailed" secondary block @click="loadSession">重新连接网关服务</n-button>
          </div>
        </n-form>
      </section>
    </div>
  </main>
</template>
