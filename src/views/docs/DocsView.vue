<script setup lang="ts">
import { onUnmounted, computed, ref, watch } from 'vue'
import { NButton, NIcon, NInput, NSelect, NSwitch, NTabs, NTab, NTable, NCollapse, NCollapseItem, NTag, useMessage } from 'naive-ui'
import { Check, Copy, ArrowRight, Key, PlugConnected, Search } from '@vicons/tabler'
import type { Provider } from '@/types'
import { copy } from '@/utils/clipboard'
import { createExample, type ExampleLanguage } from '@/utils/code-examples'
import CodeExample from '@/components/docs/CodeExample.vue'

const props = defineProps<{ providers: Provider[] }>()
const emit = defineEmits<{ navigate: [string]; 'create-key': [] }>()

const message = useMessage()
const selected = ref('all')
const model = ref('')
const stream = ref(false)
const language = ref<ExampleLanguage>('curl')
const modelQuery = ref('')
const serviceOrigin = ref(window.location.origin)
const docBaseCopied = ref(false)
let docCopyTimer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => { if (docCopyTimer) clearTimeout(docCopyTimer) })

const sections = [
  { id: 'connect', label: '客户端配置' },
  { id: 'examples', label: '调用示例' },
  { id: 'models', label: '模型与接口' },
  { id: 'questions', label: '常见问题' },
]
const activeSection = ref('connect')

const codeLanguages: { id: ExampleLanguage; label: string }[] = [
  { id: 'curl', label: 'cURL' },
  { id: 'powershell', label: 'PowerShell' },
  { id: 'python', label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
]
const languageLabel = computed(() => codeLanguages.find(item => item.id === language.value)?.label || '')

const addressError = computed(() => {
  try {
    const url = new URL(serviceOrigin.value.trim())
    return !['http:', 'https:'].includes(url.protocol) || Boolean(url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname))
  } catch {
    return true
  }
})

const origin = computed(() => addressError.value ? window.location.origin : new URL(serviceOrigin.value.trim()).origin)
const channel = computed(() => props.providers.find(p => p.id === selected.value))
const baseUrl = computed(() => origin.value + (channel.value ? '/p/' + (channel.value.slug || channel.value.id) : '') + '/v1')
const channelOptions = computed(() => [
  { label: '统一网关入口 (/v1)', value: 'all' },
  ...props.providers.map(p => ({ label: p.name + (p.enabled ? '' : '（已停用）'), value: p.id })),
])

const models = computed(() => {
  const providers = channel.value ? [channel.value] : props.providers.filter(p => p.enabled)
  return [...new Set(providers.flatMap(p => p.models.map(m => m.id)))]
})

watch([models, selected], () => { if (!models.value.includes(model.value)) model.value = models.value[0] || '' }, { immediate: true })
watch(() => props.providers, () => { if (selected.value !== 'all' && !channel.value) selected.value = 'all' })

const example = computed(() => createExample(language.value, { baseUrl: baseUrl.value, model: model.value || 'MODEL_ID', stream: stream.value }))
const modelRows = computed(() => props.providers.flatMap(p => p.models.map(m => ({ ...m, providerId: p.id, providerName: p.name, type: p.type, enabled: p.enabled }))))
const filteredModelRows = computed(() => {
  const q = modelQuery.value.trim().toLowerCase()
  return q ? modelRows.value.filter(r => `${r.providerName} ${r.id} ${r.upstream}`.toLowerCase().includes(q)) : modelRows.value
})
const modelListExample = computed(() => `curl '${baseUrl.value}/models' \\\n  -H 'Authorization: Bearer YOUR_API_KEY'`)

const issues = [
  { id: 'first', question: '如何接入客户端？', answer: '选择 OpenAI 兼容接口，填写本页 Base URL、生成的 API Key 和模型 ID。Base URL 到 /v1 为止。' },
  { id: 'channel-guide', question: '渠道凭据和模型从哪里获取？', answer: '各渠道的凭据来源、必填项和模型获取方式已列在接入指南。' },
  { id: 'address', question: '本机能用，其他电脑连不上？', answer: '将服务地址改为运行代理电脑的局域网 IP，使用当前端口。当前项目默认 8790；其他电脑不能用 127.0.0.1。服务需监听 0.0.0.0，防火墙允许该端口。' },
  { id: 'key', question: 'API Key 忘记保存了？', answer: '密钥仅在生成时显示一次，无法查看原文。编辑并轮换密钥可保留权限和已用额度；也可另外生成一个新密钥。' },
  { id: 'rotate', question: '如何更换密钥并保留配额？', answer: '编辑密钥并点击轮换密钥。旧密钥立即失效，新密钥仅显示一次，权限和已用额度保留。恢复旧备份时已有密钥保留最近轮换结果。' },
  { id: 'empty', question: 'HTTP 200 但正文为空？', answer: '推理可能先消耗输出额度。增大 max_tokens 后重试；示例使用 2048，长任务可继续增加。' },
  { id: 'disconnect', question: 'client_disconnected 是什么？', answer: '响应完成前客户端关闭了连接，可能是取消请求、客户端超时或网络中断。详情中显示为“客户端断开”。如果正常完成后仍出现，请检查客户端是否过早关闭流。' },
  { id: 'cache', question: '为什么缓存字段显示未提供？', answer: '只有上游返回缓存明细时才显示数值；旧记录无法补算。缓存读取属于输入 Tokens，推理属于输出 Tokens，不要重复相加。' },
  { id: 'model', question: 'OpenRouter 两种模型有何区别？', answer: 'openrouter/free 交给 OpenRouter 选择免费模型；openrouter/auto 由本项目按候选模型延迟选择，超时或部分上游错误时切换。实际模型见响应的 model。' },
  { id: 'priority', question: '统一入口如何选择渠道？', answer: '同模型按优先级选择；开始输出前可切换可用渠道，连续失败后进入冷却。指定渠道地址固定使用该渠道。' },
  { id: 'probe', question: '如何检测模型或在线调试？', answer: '模型检测页选择渠道，可逐个或批量检测；检测会产生上游用量。在线调试选择密钥和模型，填写消息后发送，调用计入该密钥配额。' },
  { id: 'quota', question: '配额如何计算？', answer: '在密钥编辑中设置白名单、并发及每日 / 每月限额，0 表示不限，周期按北京时间计算。Token / 费用在请求结束后结算，单次可能超额；上游缺失对应用量后暂停限额调用。' },
  { id: 'backup', question: '如何备份或迁移配置？', answer: '设置页输入备份密码加密导出；导入时选择文件、输入密码，预览并确认恢复。备份含渠道凭据和当前周期配额，不含请求历史和管理员密码。' },
  { id: 'account', question: '如何修改密码和退出其他设备？', answer: '设置页切换到账号，修改密码或撤销其他会话。修改密码后其他会话立即退出。' },
  { id: 'trace', question: '如何定位某次请求？', answer: '从接口响应头复制 X-Request-Id，进入请求记录的更多筛选，粘贴请求 ID。也可按来源区分客户端、在线调试与模型检测。' },
]

async function copyText(value: string) {
  if (addressError.value) { message.error('请填写有效的服务地址'); return }
  try {
    await copy(value)
    docBaseCopied.value = true
    if (docCopyTimer) clearTimeout(docCopyTimer)
    docCopyTimer = setTimeout(() => { docBaseCopied.value = false }, 1600)
    message.success('已复制')
  } catch (e) {
    message.error((e as Error).message)
  }
}

function validateAddress() {
  if (addressError.value) message.error('服务地址只填写协议、IP 或域名和端口')
}

watch(selected, () => { if (channel.value && !channel.value.enabled) message.warning('该渠道已停用，启用后可调用') })

function jump(id: string) {
  activeSection.value = id
  document.getElementById('docs-' + id)?.scrollIntoView({
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'start',
  })
}
</script>

<template>
  <div class="docs-layout">
    <nav class="top-segment-nav docs-nav" aria-label="文档目录">
      <button
        v-for="section in sections"
        :key="section.id"
        type="button"
        :aria-current="activeSection === section.id ? 'location' : undefined"
        @click="jump(section.id)"
      >
        {{ section.label }}
      </button>
    </nav>

    <div class="docs-content">
      <!-- 双栏交互式快速接入工作台 -->
      <div class="docs-quickstart table-surface">
        <section id="docs-connect" class="doc-section">
          <div class="doc-section-bar">
            <h2>客户端快速接入</h2>
            <n-tag size="small" :bordered="false" type="info">OpenAI 兼容</n-tag>
          </div>
          <div class="doc-config-grid">
            <label>
              服务地址
              <n-input
                v-model:value="serviceOrigin"
                :status="addressError ? 'error' : undefined"
                placeholder="http://服务器IP:8790"
                :input-props="{ autocomplete: 'off', 'aria-label': '文档服务地址' }"
                @blur="validateAddress"
              />
            </label>
            <label>
              接入渠道
              <n-select v-model:value="selected" :options="channelOptions" aria-label="文档接入渠道" />
            </label>
            <label class="span-2">
              Base URL
              <div class="copy-field">
                <code>{{ baseUrl }}</code>
                <n-button quaternary size="small" :disabled="addressError" aria-label="复制文档 Base URL" @click="copyText(baseUrl)">
                  <template #icon><n-icon :component="docBaseCopied ? Check : Copy" /></template>
                </n-button>
              </div>
            </label>
            <label>
              API Key
              <div class="copy-field">
                <code>YOUR_API_KEY</code>
                <n-button text type="primary" size="small" @click="emit('navigate', 'keys')">前往生成</n-button>
              </div>
            </label>
            <label>
              模型 ID
              <n-select
                v-model:value="model"
                :options="models.map(id => ({ label: id, value: id }))"
                filterable
                placeholder="先配置模型"
                aria-label="文档模型 ID"
              />
            </label>
          </div>
          <div class="setup-actions">
            <button type="button" @click="emit('navigate', 'providers')">
              <n-icon :component="PlugConnected" /><span>配置渠道</span><n-icon :component="ArrowRight" />
            </button>
            <button type="button" :disabled="!providers.length" @click="emit('create-key')">
              <n-icon :component="Key" /><span>生成密钥</span><n-icon :component="ArrowRight" />
            </button>
          </div>
        </section>

        <section id="docs-examples" class="doc-section">
          <div class="doc-section-bar">
            <h2>实时联动调用示例</h2>
            <label class="inline-switch">
              <span>流式响应</span>
              <n-switch v-model:value="stream" size="small" aria-label="文档流式响应" />
            </label>
          </div>
          <n-tabs v-model:value="language" type="line" size="small" :animated="false" class="example-tabs">
            <n-tab v-for="item in codeLanguages" :key="item.id" :name="item.id">{{ item.label }}</n-tab>
          </n-tabs>
          <CodeExample :code="example" :label="languageLabel" />
          <p class="doc-note">将 <code>YOUR_API_KEY</code> 替换为在「API Keys」页面生成的客户端密钥。</p>
        </section>
      </div>

      <!-- 模型映射与标准接口 -->
      <section id="docs-models" class="doc-section table-surface">
        <div class="doc-section-bar">
          <h2>已注册模型与标准接口</h2>
          <div class="toolbar-right-actions">
            <n-input
              v-if="modelRows.length > 5"
              v-model:value="modelQuery"
              size="small"
              clearable
              class="group-search-input"
              placeholder="搜索渠道或模型 ID…"
              :input-props="{ autocomplete: 'off', 'aria-label': '搜索文档模型' }"
            >
              <template #prefix><n-icon :component="Search" /></template>
            </n-input>
            <span class="muted">{{ filteredModelRows.length }} 个映射</span>
          </div>
        </div>

        <div class="doc-table-scroll">
          <n-table size="small" :bordered="false" :single-line="true" class="adaptive-doc-table">
            <colgroup>
              <col style="width: 22%; min-width: 130px" />
              <col style="width: 34%; min-width: 180px" />
              <col style="width: 34%; min-width: 180px" />
              <col style="width: 84px" />
            </colgroup>
            <thead>
              <tr><th>渠道</th><th>对外模型 ID</th><th>上游模型名</th><th>状态</th></tr>
            </thead>
            <tbody>
              <tr v-for="item in filteredModelRows" :key="item.providerId + item.id">
                <td class="cell-ellipsis" :title="item.providerName"><span class="provider-name">{{ item.providerName }}</span></td>
                <td class="cell-ellipsis" :title="item.id"><code class="model-inline-code">{{ item.id }}</code></td>
                <td class="cell-ellipsis" :title="item.upstream"><code>{{ item.upstream }}</code></td>
                <td><span :class="['status-text', { disabled: !item.enabled }]">{{ item.enabled ? '启用' : '停用' }}</span></td>
              </tr>
              <tr v-if="!filteredModelRows.length">
                <td colspan="4" class="muted">{{ modelRows.length ? '无匹配的模型映射' : '暂无模型，请先添加渠道。' }}</td>
              </tr>
            </tbody>
          </n-table>
        </div>

        <div class="endpoint-reference-grid">
          <div class="endpoint-ref-card">
            <span class="http-method">GET</span>
            <code>/v1/models</code>
            <span>获取当前密钥可访问的模型目录</span>
          </div>
          <div class="endpoint-ref-card">
            <span class="http-method post">POST</span>
            <code>/v1/chat/completions</code>
            <span>发起流式或非流式对话补全请求</span>
          </div>
        </div>

        <CodeExample :code="modelListExample" label="查询模型" />
      </section>

      <!-- 常见问题与错误码排查 -->
      <section id="docs-questions" class="doc-section table-surface">
        <div class="doc-section-bar"><h2>常见问题与状态码速查</h2></div>
        <div class="docs-faq-grid">
          <n-collapse :default-expanded-names="['first']" class="docs-questions">
            <n-collapse-item v-for="issue in issues" :key="issue.id" :name="issue.id" :title="issue.question">
              <p>
                {{ issue.answer }}
                <n-button v-if="issue.id === 'channel-guide'" text type="primary" @click="emit('navigate', 'channel-guide')">查看渠道接入</n-button>
              </p>
            </n-collapse-item>
          </n-collapse>

          <div class="status-ref-box">
            <h3>HTTP 状态码排查项</h3>
            <div class="doc-table-scroll">
              <n-table size="small" :bordered="false" class="error-reference">
                <colgroup>
                  <col style="width: 92px" />
                  <col />
                </colgroup>
                <thead><tr><th>状态码</th><th>排查方向</th></tr></thead>
                <tbody>
                  <tr><td><code>400</code></td><td>JSON 请求体语法、模型 ID 及 messages 字段格式。</td></tr>
                  <tr><td><code>401</code></td><td>客户端 API Key 是否正确、启用且未过期；或上游凭据是否有效。</td></tr>
                  <tr><td><code>403</code></td><td>目标渠道是否启用，密钥是否授权该渠道与模型白名单。</td></tr>
                  <tr><td><code>429</code></td><td>触发密钥 RPM / 配额上限，或上游平台返回速率限制。</td></tr>
                  <tr><td><code>502 / 504</code></td><td>上游凭据失效、出站代理不可达、网络波动或超时参数过短。</td></tr>
                </tbody>
              </n-table>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
