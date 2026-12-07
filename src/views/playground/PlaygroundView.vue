<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { NButton, NIcon, NInput, NInputNumber, NSelect, NSwitch, NTag, useMessage } from 'naive-ui'
import { Bolt, Copy, Eraser, PlayerStop, Send, Terminal2 } from '@vicons/tabler'
import { copy } from '@/utils/clipboard'
import { number, duration, money } from '@/utils/format'
import { sendPlayground } from '@/api/playground'
import { useConsoleStore } from '@/store/console'
import type { ApiKey, Provider } from '@/types'

const props = defineProps<{ providers: Provider[]; keys: ApiKey[] }>()
const message = useMessage()
const { now } = useConsoleStore()

const keyId = ref<string | null>(props.keys.find(k => k.enabled)?.id || null)
const providerId = ref<string | null>(null)
const model = ref<string | null>(null)
const prompt = ref('')
const maxTokens = ref(2048)
const stream = ref(true)
const busy = ref(false)
const output = ref('')
const reasoning = ref('')
const usage = ref<Record<string, number> | null>(null)
const elapsed = ref<number | null>(null)
const first = ref<number | null>(null)
const resultState = ref<'idle' | 'running' | 'success' | 'stopped' | 'error'>('idle')

const starterPrompts = [
  { label: '连通性快测', text: '请简短回复“连接正常”，并说明你当前的模型身份。' },
  { label: '推理思维链测试', text: '一个水池单开进水管 6 小时注满，单开排水管 9 小时排空，同时打开几小时注满？请一步步推导。' },
  { label: 'JSON 结构化输出', text: '请仅输出一个合法的 JSON 对象，包含 service: "model-station", ok: true, latencyCheck: "pass" 三个字段。' },
]

const stateLabel = computed(() => ({
  idle: '待发送',
  running: '生成中',
  success: '已完成',
  stopped: '已停止',
  error: '失败',
})[resultState.value])

const outputTokens = computed(() => usage.value?.completion_tokens ?? usage.value?.output_tokens ?? null)
const tokensPerSec = computed(() => {
  if (!outputTokens.value || !elapsed.value || elapsed.value <= 0) return null
  const genMs = first.value != null && elapsed.value > first.value ? elapsed.value - first.value : elapsed.value
  return genMs > 50 ? `${((outputTokens.value / genMs) * 1000).toFixed(1)} tok/s` : null
})

const availableKeys = computed(() => props.keys.filter(k => k.enabled && (!k.expiresAt || k.expiresAt > now.value)))
const key = computed(() => props.keys.find(k => k.id === keyId.value))
const channels = computed(() => props.providers.filter(p => p.enabled && key.value?.providerIds.includes(p.id)))
const models = computed(() => (
  [...new Set(channels.value.filter(p => !providerId.value || p.id === providerId.value).flatMap(p => p.models.map(m => m.id)))]
    .filter(id => !key.value?.modelAllowlist?.length || key.value.modelAllowlist.includes(id))
    .map(id => ({ label: id, value: id }))
))

watch(channels, value => { if (providerId.value && !value.some(p => p.id === providerId.value)) providerId.value = null }, { immediate: true })
watch(models, value => { if (!value.some(m => m.value === model.value)) model.value = value[0]?.value || null }, { immediate: true })
watch(availableKeys, value => { if (!busy.value && !value.some(k => k.id === keyId.value)) keyId.value = value[0]?.id || null }, { immediate: true })

let controller: AbortController | undefined
let ticker: ReturnType<typeof setInterval> | undefined
let mounted = true

function fillStarter(text: string) {
  if (busy.value) return
  prompt.value = text
  document.getElementById('playground-prompt')?.focus()
}

async function send() {
  if (busy.value || !keyId.value || !model.value || !prompt.value.trim()) return
  busy.value = true
  output.value = ''
  reasoning.value = ''
  usage.value = null
  first.value = null
  elapsed.value = null
  controller = new AbortController()
  const started = performance.now()
  resultState.value = 'running'
  ticker = setInterval(() => { elapsed.value = Math.round(performance.now() - started) }, 250)
  try {
    const response = await sendPlayground({
      keyId: keyId.value,
      providerId: providerId.value,
      model: model.value,
      stream: stream.value,
      max_tokens: maxTokens.value,
      messages: [{ role: 'user', content: prompt.value }],
    }, controller.signal)
    let completed = false
    let finished = false
    const accept = (json: any) => {
      if (json.error) throw new Error(json.error.message || '上游返回错误')
      const choice = json.choices?.[0]
      const part = choice?.delta || choice?.message
      if (part?.content || part?.reasoning_content || part?.tool_calls?.length) first.value ??= Math.round(performance.now() - started)
      if (part?.content) output.value += part.content
      if (part?.reasoning_content) reasoning.value += part.reasoning_content
      if (part?.tool_calls?.length) output.value += JSON.stringify(part.tool_calls, null, 2)
      if (json.usage) usage.value = json.usage
      if (choice?.finish_reason) finished = true
      if (output.value.length + reasoning.value.length > 4 * 1024 * 1024) throw new Error('调试输出超过 4 MB')
    }
    if ((response.headers.get('content-type') || '').includes('text/event-stream')) {
      const reader = response.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      const consume = (block: string) => {
        const data = block.split('\n').filter(v => v.startsWith('data:')).map(v => v.slice(5).trimStart()).join('\n').trim()
        if (data === '[DONE]') completed = true
        else if (data) accept(JSON.parse(data))
      }
      try {
        while (!completed) {
          const chunk = await reader.read()
          buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true })
          buffer = buffer.replace(/\r\n/g, '\n')
          let end
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            consume(buffer.slice(0, end))
            buffer = buffer.slice(end + 2)
            if (completed) break
          }
          if (buffer.length > 8 * 1024 * 1024) throw new Error('上游事件过大')
          if (chunk.done) { if (buffer.trim()) consume(buffer); break }
        }
        if (!completed && !finished) throw new Error('流式响应中断')
      } finally {
        await reader.cancel().catch(() => {})
      }
    } else {
      accept(await response.json())
    }
    resultState.value = 'success'
    if (mounted) message.success('请求完成')
  } catch (e) {
    resultState.value = controller.signal.aborted ? 'stopped' : 'error'
    if (mounted) {
      if (controller.signal.aborted) message.info('已停止生成')
      else message.error((e as Error).message)
    }
  } finally {
    if (ticker) clearInterval(ticker)
    ticker = undefined
    elapsed.value = Math.round(performance.now() - started)
    busy.value = false
  }
}

async function copyContent(text: string) {
  try { await copy(text); message.success('已复制') } catch (e) { message.error((e as Error).message) }
}

function clearResult() {
  if (busy.value) return
  output.value = ''
  reasoning.value = ''
  usage.value = null
  elapsed.value = null
  first.value = null
  resultState.value = 'idle'
}

onUnmounted(() => {
  mounted = false
  controller?.abort()
  if (ticker) clearInterval(ticker)
})
</script>

<template>
  <div class="playground-page">
    <!-- 顶部全宽参数控制舱 -->
    <aside class="playground-connections table-surface" aria-label="调试配置">
      <label class="pg-field">
        <span>调用密钥</span>
        <n-select
          v-model:value="keyId"
          :disabled="busy"
          filterable
          :options="availableKeys.map(k => ({ label: k.name, value: k.id }))"
          placeholder="选择有效密钥"
          aria-label="调试密钥"
        />
      </label>
      <label class="pg-field">
        <span>路由渠道</span>
        <n-select
          v-model:value="providerId"
          :disabled="busy"
          clearable
          :options="channels.map(p => ({ label: p.name, value: p.id }))"
          placeholder="按优先级自动路由"
          aria-label="调试渠道"
        />
      </label>
      <label class="pg-field pg-field-model">
        <span>目标模型</span>
        <n-select
          v-model:value="model"
          :disabled="busy"
          filterable
          :options="models"
          placeholder="选择模型"
          aria-label="调试模型"
        />
      </label>
      <label class="pg-field pg-field-num">
        <span>输出上限</span>
        <n-input-number
          v-model:value="maxTokens"
          :disabled="busy"
          :min="1"
          :max="32768"
          :show-button="false"
          :input-props="{ autocomplete: 'off', 'aria-label': '调试输出上限' }"
        />
      </label>
      <label class="pg-stream-toggle">
        <span>流式响应</span>
        <n-switch v-model:value="stream" :disabled="busy" size="small" aria-label="调试流式输出" />
      </label>
    </aside>

    <!-- 双栏对称流式工作台 -->
    <div class="playground-workbench table-surface">
      <section class="playground-editor" aria-label="调试消息">
        <div class="playground-pane-toolbar">
          <label for="playground-prompt" class="pane-field-label">用户输入 (User Message)</label>
          <span class="muted">{{ prompt.length ? `${number(prompt.length)} 字符` : 'Ctrl / ⌘ + Enter 发送' }}</span>
        </div>

        <n-input
          v-model:value="prompt"
          type="textarea"
          class="playground-prompt"
          :disabled="busy"
          :resizable="false"
          placeholder="在此输入测试消息，或点击下方预设示例快速验证渠道…"
          :input-props="{ id: 'playground-prompt', autocomplete: 'off' }"
          @keydown.ctrl.enter.prevent="send"
          @keydown.meta.enter.prevent="send"
        />

        <div class="playground-starters">
          <span class="muted">快捷示例：</span>
          <button
            v-for="sp in starterPrompts"
            :key="sp.label"
            type="button"
            class="starter-chip"
            :disabled="busy"
            @click="fillStarter(sp.text)"
          >
            {{ sp.label }}
          </button>
        </div>

        <div class="playground-editor-footer">
          <n-button quaternary size="small" :disabled="busy || !prompt" @click="prompt = ''">清空输入</n-button>
          <n-button v-if="busy" secondary type="error" @click="controller?.abort()">
            <template #icon><n-icon :component="PlayerStop" /></template>停止生成
          </n-button>
          <n-button v-else type="primary" :disabled="!keyId || !model || !prompt.trim()" title="发送（Ctrl / ⌘ + Enter）" @click="send">
            <template #icon><n-icon :component="Send" /></template>发送请求
          </n-button>
        </div>
      </section>

      <section class="playground-result" aria-label="调试结果" :aria-busy="busy">
        <div class="playground-pane-toolbar">
          <span class="pane-field-label">实时输出与遥测</span>
          <div class="playground-result-actions">
            <n-tag
              size="small"
              :bordered="false"
              :type="resultState === 'error' ? 'error' : resultState === 'success' ? 'success' : resultState === 'running' ? 'info' : 'default'"
              role="status"
            >
              {{ stateLabel }}
            </n-tag>
            <n-button size="small" quaternary :disabled="!output && !reasoning" aria-label="复制调试结果" title="复制输出正文" @click="copyContent(output || reasoning)">
              <template #icon><n-icon :component="Copy" /></template>
            </n-button>
            <n-button size="small" quaternary :disabled="busy || (!output && !reasoning)" aria-label="清空调试结果" title="清空结果" @click="clearResult">
              <template #icon><n-icon :component="Eraser" /></template>
            </n-button>
          </div>
        </div>

        <div class="playground-result-body">
          <template v-if="reasoning || output">
            <details v-if="reasoning" open class="reasoning-fold">
              <summary>
                <n-icon :component="Bolt" :size="14" />
                <span>推理思考链 ({{ number(reasoning.length) }} 字符)</span>
                <button type="button" class="inline-copy-link" @click.stop="copyContent(reasoning)">复制思考</button>
              </summary>
              <pre class="reasoning-text">{{ reasoning }}</pre>
            </details>
            <pre v-if="output" class="playground-response-text" tabindex="0">{{ output }}</pre>
          </template>
          <div v-else class="playground-placeholder">
            <span class="placeholder-icon" aria-hidden="true"><n-icon :component="Terminal2" :size="24" /></span>
            <strong>{{ busy ? '正在等待上游首字返回…' : '准备就绪' }}</strong>
            <p>{{ busy ? '流式连接已建立，正在接收上游数据块' : '选择密钥与模型并发送消息，实时检视推理思维链、首字延迟与 Token 消耗' }}</p>
          </div>
        </div>

        <dl class="playground-metrics">
          <div><dt>首字延迟</dt><dd>{{ duration(first) }}</dd></div>
          <div><dt>总耗时</dt><dd>{{ duration(elapsed) }}</dd></div>
          <div><dt>输入 Tokens</dt><dd>{{ number(usage?.prompt_tokens ?? usage?.input_tokens) }}</dd></div>
          <div>
            <dt>输出 Tokens</dt>
            <dd>{{ number(outputTokens) }}<small v-if="tokensPerSec" class="tok-rate"> · {{ tokensPerSec }}</small></dd>
          </div>
          <div><dt>费用</dt><dd>{{ money(usage?.cost) }}</dd></div>
        </dl>
      </section>
    </div>
  </div>
</template>
