<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { NButton, NEmpty, NFormItem, NIcon, NInput, NInputNumber, NPopover, NSelect, NSwitch, NTab, NTabs, NTag, useMessage } from 'naive-ui'
import { AdjustmentsHorizontal, Copy, Eraser, PlayerStop, Send } from '@vicons/tabler'
import { copy } from '@/utils/clipboard'
import { number, duration, money } from '@/utils/format'
import { sendPlayground } from '@/api/playground'
import { useConsoleStore } from '@/store/console'
import type { ApiKey, Provider } from '@/types'

const props = defineProps<{ providers: Provider[]; keys: ApiKey[] }>(), message = useMessage()
const { now } = useConsoleStore()
const keyId = ref<string | null>(props.keys.find(k => k.enabled)?.id || null), providerId = ref<string | null>(null), model = ref<string | null>(null)
const prompt = ref(''), maxTokens = ref(2048), stream = ref(true), busy = ref(false), output = ref(''), reasoning = ref(''), resultTab = ref('content')
const usage = ref<Record<string, number> | null>(null), elapsed = ref<number | null>(null), first = ref<number | null>(null)
const resultState = ref<'idle' | 'running' | 'success' | 'stopped' | 'error'>('idle')
const visibleOutput = computed(() => resultTab.value === 'reasoning' ? reasoning.value : output.value)
const stateLabel = computed(() => ({ idle: '待发送', running: '生成中', success: '已完成', stopped: '已停止', error: '失败' })[resultState.value])
const availableKeys = computed(() => props.keys.filter(k => k.enabled && (!k.expiresAt || k.expiresAt > now.value)))
const key = computed(() => props.keys.find(k => k.id === keyId.value))
const channels = computed(() => props.providers.filter(p => p.enabled && key.value?.providerIds.includes(p.id)))
const models = computed(() => [...new Set(channels.value.filter(p => !providerId.value || p.id === providerId.value).flatMap(p => p.models.map(m => m.id)))].filter(id => !key.value?.modelAllowlist?.length || key.value.modelAllowlist.includes(id)).map(id => ({ label: id, value: id })))
watch(channels, value => { if (providerId.value && !value.some(p => p.id === providerId.value)) providerId.value = null }, { immediate: true })
watch(models, value => { if (!value.some(m => m.value === model.value)) model.value = value[0]?.value || null }, { immediate: true })
watch(availableKeys, value => { if (!busy.value && !value.some(k => k.id === keyId.value)) keyId.value = value[0]?.id || null }, { immediate: true })
let controller: AbortController | undefined, ticker: ReturnType<typeof setInterval> | undefined, mounted = true
async function send() {
  if (busy.value || !keyId.value || !model.value || !prompt.value.trim()) return
  busy.value = true; output.value = ''; reasoning.value = ''; usage.value = null; first.value = null; elapsed.value = null; resultTab.value = 'content'
  controller = new AbortController(); const started = performance.now()
  resultState.value = 'running'
  ticker = setInterval(() => { elapsed.value = Math.round(performance.now() - started) }, 250)
  try {
    const response = await sendPlayground({ keyId: keyId.value, providerId: providerId.value, model: model.value, stream: stream.value, max_tokens: maxTokens.value, messages: [{ role: 'user', content: prompt.value }] }, controller.signal)
    let completed = false, finished = false
    const accept = (json: any) => {
      if (json.error) throw new Error(json.error.message || '上游返回错误')
      const choice = json.choices?.[0], part = choice?.delta || choice?.message
      if (part?.content || part?.reasoning_content || part?.tool_calls?.length) first.value ??= Math.round(performance.now() - started)
      if (part?.content) output.value += part.content
      if (part?.reasoning_content) reasoning.value += part.reasoning_content
      if (part?.tool_calls?.length) output.value += JSON.stringify(part.tool_calls, null, 2)
      if (json.usage) usage.value = json.usage
      if (choice?.finish_reason) finished = true
      if (output.value.length + reasoning.value.length > 4 * 1024 * 1024) throw new Error('调试输出超过 4 MB')
    }
    if ((response.headers.get('content-type') || '').includes('text/event-stream')) {
      const reader = response.body!.getReader(), decoder = new TextDecoder(); let buffer = ''
      const consume = (block: string) => {
        const data = block.split('\n').filter(v => v.startsWith('data:')).map(v => v.slice(5).trimStart()).join('\n').trim()
        if (data === '[DONE]') completed = true
        else if (data) accept(JSON.parse(data))
      }
      try {
        while (!completed) {
          const chunk = await reader.read()
          buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true }); buffer = buffer.replace(/\r\n/g, '\n')
          let end; while ((end = buffer.indexOf('\n\n')) >= 0) { consume(buffer.slice(0, end)); buffer = buffer.slice(end + 2); if (completed) break }
          if (buffer.length > 8 * 1024 * 1024) throw new Error('上游事件过大')
          if (chunk.done) { if (buffer.trim()) consume(buffer); break }
        }
        if (!completed && !finished) throw new Error('流式响应中断')
      } finally { await reader.cancel().catch(() => {}) }
    } else accept(await response.json())
    resultState.value = 'success'
    if (mounted) message.success('请求完成')
  } catch (e) {
    resultState.value = controller.signal.aborted ? 'stopped' : 'error'
    if (mounted) { if (controller.signal.aborted) message.info('已停止生成'); else message.error((e as Error).message) }
  } finally { if (ticker) clearInterval(ticker); ticker = undefined; elapsed.value = Math.round(performance.now() - started); busy.value = false }
}
async function copyOutput() { try { await copy(resultTab.value === 'reasoning' ? reasoning.value : output.value); message.success('已复制') } catch (e) { message.error((e as Error).message) } }
function clearResult() { if (busy.value) return; output.value = ''; reasoning.value = ''; usage.value = null; elapsed.value = null; first.value = null; resultState.value = 'idle' }
onUnmounted(() => { mounted = false; controller?.abort(); if (ticker) clearInterval(ticker) })
</script>

<template>
  <div class="playground-page">
    <div class="playground-workbench">
      <div class="playground-connections">
        <label>密钥<n-select v-model:value="keyId" :disabled="busy" filterable :options="availableKeys.map(k => ({ label: k.name, value: k.id }))" placeholder="选择密钥" aria-label="调试密钥" /></label>
        <label>渠道<n-select v-model:value="providerId" :disabled="busy" clearable :options="channels.map(p => ({ label: p.name, value: p.id }))" placeholder="自动路由" aria-label="调试渠道" /></label>
        <label>模型<n-select v-model:value="model" :disabled="busy" filterable :options="models" placeholder="选择模型" aria-label="调试模型" /></label>
      </div>
      <section class="playground-editor" aria-label="调试消息">
        <div class="playground-pane-toolbar">
          <label for="playground-prompt" class="pane-field-label">消息</label>
          <n-popover trigger="click" placement="bottom-end" :show-arrow="false">
            <template #trigger><n-button size="small" quaternary :disabled="busy"><template #icon><n-icon :component="AdjustmentsHorizontal" /></template>参数</n-button></template>
            <div class="playground-parameters">
              <n-form-item label="输出上限" :show-feedback="false"><n-input-number v-model:value="maxTokens" :disabled="busy" :min="1" :max="32768" :input-props="{ autocomplete: 'off', 'aria-label': '调试输出上限' }" /></n-form-item>
              <div class="parameter-toggle"><span>流式输出</span><n-switch v-model:value="stream" :disabled="busy" aria-label="调试流式输出" /></div>
            </div>
          </n-popover>
        </div>
        <n-input v-model:value="prompt" type="textarea" class="playground-prompt" :disabled="busy" :resizable="false" placeholder="输入消息" :input-props="{ id: 'playground-prompt', autocomplete: 'off' }" @keydown.ctrl.enter.prevent="send" @keydown.meta.enter.prevent="send" />
        <div class="playground-editor-footer">
          <n-button quaternary size="small" :disabled="busy || !prompt" @click="prompt = ''">清空</n-button>
          <n-button v-if="busy" secondary type="error" @click="controller?.abort()"><template #icon><n-icon :component="PlayerStop" /></template>停止生成</n-button>
          <n-button v-else type="primary" :disabled="!keyId || !model || !prompt.trim()" title="发送（Ctrl / ⌘ + Enter）" @click="send"><template #icon><n-icon :component="Send" /></template>发送</n-button>
        </div>
      </section>
      <section class="playground-result" aria-label="调试结果" :aria-busy="busy">
        <div class="playground-pane-toolbar">
          <n-tabs v-model:value="resultTab" type="line" size="small" :animated="false"><n-tab name="content">输出</n-tab><n-tab name="reasoning">推理</n-tab></n-tabs>
          <div class="playground-result-actions">
            <n-tag size="small" :bordered="false" :type="resultState === 'error' ? 'error' : resultState === 'success' ? 'success' : resultState === 'running' ? 'info' : 'default'" role="status">{{ stateLabel }}</n-tag>
            <n-button size="small" quaternary :disabled="!visibleOutput" aria-label="复制调试结果" title="复制" @click="copyOutput"><template #icon><n-icon :component="Copy" /></template></n-button>
            <n-button size="small" quaternary :disabled="busy || (!output && !reasoning)" aria-label="清空调试结果" title="清空结果" @click="clearResult"><template #icon><n-icon :component="Eraser" /></template></n-button>
          </div>
        </div>
        <div class="playground-result-body">
          <pre v-if="visibleOutput" class="playground-response-text" tabindex="0">{{ visibleOutput }}</pre>
          <n-empty v-else size="small" :description="busy ? '等待响应' : resultTab === 'reasoning' ? '暂无推理内容' : '暂无输出'" class="playground-empty" />
        </div>
        <dl class="playground-metrics">
          <div><dt>输入 Tokens</dt><dd>{{ number(usage?.prompt_tokens ?? usage?.input_tokens) }}</dd></div>
          <div><dt>输出 Tokens</dt><dd>{{ number(usage?.completion_tokens ?? usage?.output_tokens) }}</dd></div>
          <div><dt>费用</dt><dd>{{ money(usage?.cost) }}</dd></div>
          <div><dt>首字延迟</dt><dd>{{ duration(first) }}</dd></div>
          <div><dt>耗时</dt><dd>{{ duration(elapsed) }}</dd></div>
        </dl>
      </section>
    </div>
  </div>
</template>

<style scoped>
.playground-page { display: grid; gap: 16px; min-width: 0; }
.playground-connections {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.45fr);
  grid-column: 1 / -1;
  gap: 8px 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}
.playground-connections label { display: grid; gap: 6px; color: var(--text-secondary); font-size: 12px; font-weight: 500; min-width: 0; }
.playground-workbench {
  display: grid;
  grid-template-columns: minmax(256px, .85fr) minmax(0, 1.15fr);
  grid-template-rows: auto 1fr;
  min-width: 0;
  min-height: clamp(500px, calc(100dvh - 116px), 800px);
  border: 1px solid var(--border);
  background: var(--surface);
  border-radius: var(--radius-lg);
  overflow: hidden;
}
.playground-editor, .playground-result { display: flex; flex-direction: column; min-width: 0; }
.playground-editor { border-right: 1px solid var(--border); }
.playground-pane-toolbar { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 0 16px; border-bottom: 1px solid var(--border-subtle); background: var(--surface-alt); }
.pane-field-label { flex: 1; color: var(--text-strong); font-size: 13px; font-weight: 600; }
.playground-prompt { flex: 1; min-height: 300px; --n-border: 0 !important; --n-border-hover: 0 !important; --n-border-focus: 0 !important; --n-box-shadow-focus: none !important; --n-border-radius: 0 !important; }
.playground-prompt :deep(.n-input-wrapper) { min-height: inherit; height: 100%; }
.playground-prompt :deep(.n-input__textarea) { min-height: inherit; height: 100%; }
.playground-prompt :deep(.n-input__textarea-el) { min-height: inherit; height: 100%; padding: 16px; line-height: 1.8; }
.playground-prompt:focus-within { box-shadow: inset 3px 0 var(--accent); }
.playground-editor-footer { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--border-subtle); background: var(--surface-alt); }
.playground-parameters { display: grid; width: min(230px, calc(100vw - 48px)); gap: 16px; padding: 4px; }
.playground-parameters :deep(.n-input-number) { width: 100%; }
.parameter-toggle { display: flex; align-items: center; justify-content: space-between; gap: 16px; font-size: 12px; color: var(--muted); }
.playground-pane-toolbar > :deep(.n-tabs) { flex: 1; min-width: 0; }
.playground-result-actions { display: flex; align-items: center; gap: 2px; flex-shrink: 0; }
.playground-result-actions :deep(.n-tag) { margin-right: 6px; }
.playground-result-body { display: flex; flex: 1; min-height: 300px; max-height: 65dvh; overflow: auto; }
.playground-response-text { margin: 0; padding: 16px; white-space: pre-wrap; overflow-wrap: anywhere; max-width: 100%; font: inherit; line-height: 1.8; color: var(--text-strong); }
.playground-empty { margin: auto; padding: 30px 12px; }
.playground-metrics { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; padding: 12px 16px; margin: 0; background: var(--surface-alt); border-top: 1px solid var(--border-subtle); }
.playground-metrics dt { color: var(--muted); font-size: 11px; margin-bottom: 4px; }
.playground-metrics dd { margin: 0; color: var(--text-strong); font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
@media (max-width: 1150px) { .playground-metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 800px) {
  .playground-workbench { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto; min-height: 0; }
  .playground-editor { border-right: 0; border-bottom: 1px solid var(--border); }
  .playground-prompt { min-height: 200px; }
  .playground-result-body { min-height: 260px; max-height: 60dvh; }
  .playground-metrics { grid-template-columns: repeat(5, minmax(0, 1fr)); }
}
@media (max-width: 650px) {
  .playground-page { gap: 12px; }
  .playground-connections { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding: 12px; }
  .playground-connections label:last-child { grid-column: 1 / -1; }
  .playground-pane-toolbar { padding: 0 12px; gap: 8px; }
  .playground-response-text { padding: 12px; }
  .playground-metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; padding: 12px; }
  .playground-result-actions :deep(.n-tag) { margin-right: 2px; }
}
</style>
