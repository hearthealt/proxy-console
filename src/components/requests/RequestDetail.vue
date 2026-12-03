<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NDrawer, NDrawerContent, NIcon, NTag, NCollapse, NCollapseItem, useMessage } from 'naive-ui'
import { ChevronDown, ChevronUp, Copy, X } from '@vicons/tabler'
import { copy } from '@/utils/clipboard'
import type { UsageRecord } from '@/types'
import { date, duration, money, number, rate } from '@/utils/format'
import { errorLabel, errorExplanation, finishReasonLabel, requestResult } from '@/utils/request-status'

const props = defineProps<{
  show: boolean
  record: UsageRecord | null
  inline?: boolean
  hasPrev?: boolean
  hasNext?: boolean
}>()

const emit = defineEmits<{
  'update:show': [boolean]
  prev: []
  next: []
}>()

const message = useMessage()

async function copyId() {
  if (!props.record) return
  try {
    await copy(props.record.id)
    message.success('请求 ID 已复制')
  } catch (e) {
    message.error((e as Error).message)
  }
}

const token = (value?: number | null) => value == null ? '未提供' : number(value)
const cost = (value?: number | null) => value == null ? '未提供' : money(value)
const isEmptyVal = (val: string) => val === '未提供' || val === '—'

const waterfall = computed(() => {
  const r = props.record
  if (!r || !r.durationMs || r.durationMs <= 0) return null
  const total = r.durationMs
  const ttft = r.firstTokenMs != null ? Math.min(total, Math.max(0, r.firstTokenMs)) : null
  const ttftPct = ttft != null ? Math.round((ttft / total) * 100) : 0
  return {
    total,
    ttft,
    rest: ttft != null ? Math.max(0, total - ttft) : total,
    ttftPct,
    restPct: Math.max(0, 100 - ttftPct),
  }
})

const extraTokenRows = computed<[string, string][]>(() => {
  const r = props.record
  if (!r) return []
  return [
    ['输入音频 Tokens', token(r.inputAudioTokens)],
    ['输入图像 Tokens', token(r.inputImageTokens)],
    ['输出音频 Tokens', token(r.outputAudioTokens)],
    ['采纳预测 Tokens', token(r.acceptedPredictionTokens)],
    ['未采纳预测 Tokens', token(r.rejectedPredictionTokens)],
  ]
})

const hasExtraTokens = computed(() => {
  const r = props.record
  return Boolean(r && [r.inputAudioTokens, r.inputImageTokens, r.outputAudioTokens, r.acceptedPredictionTokens, r.rejectedPredictionTokens].some(v => v != null))
})

const groups = computed(() => {
  const r = props.record
  if (!r) return []
  const cacheRatio = r.cacheHitRate ?? (r.cachedTokens != null && r.promptTokens ? r.cachedTokens / r.promptTokens : null)
  const coreUsage: [string, string][] = [
    ['输入 Tokens', token(r.promptTokens)],
    ['输出 Tokens', token(r.completionTokens)],
    ['推理 Tokens', token(r.reasoningTokens)],
    ['总 Tokens', token(r.totalTokens)],
    ['缓存读取 Tokens', token(r.cachedTokens)],
    ['缓存写入 Tokens', token(r.cacheWriteTokens)],
    ['缓存命中率', cacheRatio == null ? '未提供' : rate(cacheRatio)],
  ]
  return [
    {
      id: 'req',
      name: '请求上下文',
      rows: [
        ['时间', date(r.ts)],
        ['状态码', String(r.status)],
        ['渠道', r.providerName || '—'],
        ['密钥名称', r.keyName || '—'],
        ['模型', r.model || '—'],
        ['上游模型', r.upstreamModel || '—'],
        ['耗时', duration(r.durationMs)],
        ['首字延迟', duration(r.firstTokenMs)],
        ['结束原因', finishReasonLabel(r.finishReason)],
        ['响应方式', r.stream ? '流式' : '非流式'],
        ['来源', r.source === 'probe' ? '模型检测' : r.source === 'playground' ? '在线调试' : '客户端'],
      ],
    },
    {
      id: 'usage',
      name: 'Token 用量',
      rows: hasExtraTokens.value ? [...coreUsage, ...extraTokenRows.value] : coreUsage,
    },
    {
      id: 'cost',
      name: '费用核算',
      rows: [
        ['费用（USD）', cost(r.cost)],
        ['上游成本（USD）', cost(r.upstreamCost)],
        ['输入成本（USD）', cost(r.inputCost)],
        ['输出成本（USD）', cost(r.outputCost)],
        ['Credit', token(r.credit)],
      ],
    },
    {
      id: 'trace',
      name: '参数与追踪',
      rows: [
        ['消息条数', token(r.messageCount)],
        ['输出上限', token(r.maxTokens)],
        ['Temperature', token(r.temperature)],
        ['客户端 IP', r.client || '—'],
        ['错误原因', errorLabel(r.errorCode, r.status)],
        ['错误码', r.errorCode || '—'],
        ['请求 ID', r.id],
        ['上游响应 ID', r.upstreamResponseId || '—'],
      ],
    },
  ]
})
</script>

<template>
  <!-- 桌面端内联粘性检视台 -->
  <div v-if="inline && show && record" class="inline-inspector table-surface" role="region" aria-label="请求详情检视面板">
    <header class="inspector-head">
      <div class="inspector-title-row">
        <strong>请求详情</strong>
        <div class="inspector-step-btns">
          <button type="button" class="step-icon-btn" :disabled="!hasPrev" title="上一条记录 (↑)" aria-label="上一条记录" @click="emit('prev')">
            <n-icon :component="ChevronUp" :size="15" />
          </button>
          <button type="button" class="step-icon-btn" :disabled="!hasNext" title="下一条记录 (↓)" aria-label="下一条记录" @click="emit('next')">
            <n-icon :component="ChevronDown" :size="15" />
          </button>
        </div>
      </div>
      <button type="button" class="step-icon-btn" title="关闭检视面板 (Esc)" aria-label="关闭请求详情" @click="emit('update:show', false)">
        <n-icon :component="X" :size="16" />
      </button>
    </header>

    <div class="inspector-scroll-body">
      <div class="request-detail-summary">
        <div class="request-detail-status">
          <n-tag :type="record.ok ? 'success' : record.errorCode === 'client_disconnected' ? 'warning' : 'error'" size="small" :bordered="false">
            {{ requestResult(record) }}
          </n-tag>
          <span class="http-code-pill">HTTP {{ record.status }}</span>
          <span v-if="record.finishReason" class="muted">{{ finishReasonLabel(record.finishReason) }}</span>
        </div>
        <div class="request-detail-id">
          <code :title="record.id">{{ record.id }}</code>
          <n-button quaternary size="small" aria-label="复制请求 ID" title="复制请求 ID" @click="copyId">
            <template #icon><n-icon :component="Copy" /></template>
          </n-button>
        </div>
      </div>

      <p v-if="record.errorCode" class="request-error-explanation">{{ errorExplanation(record.errorCode, record.status) }}</p>

      <div v-if="waterfall" class="latency-waterfall">
        <div class="waterfall-head">
          <span>响应耗时分解</span>
          <strong>总计 {{ duration(waterfall.total) }}</strong>
        </div>
        <div class="waterfall-track" aria-hidden="true">
          <span v-if="waterfall.ttft != null" class="wf-ttft" :style="{ width: `${waterfall.ttftPct}%` }" />
          <span class="wf-stream" :style="{ width: `${waterfall.restPct}%` }" />
        </div>
        <div class="waterfall-legend">
          <span v-if="waterfall.ttft != null"><i class="dot-ttft" />首字等待 {{ duration(waterfall.ttft) }}</span>
          <span><i class="dot-stream" />{{ waterfall.ttft != null ? `生成传输 ${duration(waterfall.rest)}` : '全程耗时' }}</span>
        </div>
      </div>

      <section v-if="record.attempts?.length" class="request-detail-group attempts-box">
        <h3>路由尝试链路 ({{ record.attempts.length }})</h3>
        <ol class="attempts-timeline">
          <li v-for="(attempt, index) in record.attempts" :key="index" class="attempt-node">
            <div class="attempt-top">
              <strong>{{ attempt.providerName }}</strong>
              <span :class="['attempt-code', attempt.status >= 200 && attempt.status < 300 ? 'ok' : 'err']">HTTP {{ attempt.status }}</span>
              <span class="muted">{{ duration(attempt.durationMs) }}</span>
            </div>
            <div v-if="attempt.errorCode" class="attempt-err">{{ errorLabel(attempt.errorCode, attempt.status) }}</div>
          </li>
        </ol>
      </section>

      <div class="request-detail-sections">
        <section v-for="group in groups" :key="group.id" class="request-detail-group">
          <h3>{{ group.name }}</h3>
          <dl class="request-details">
            <div v-for="[label, value] in group.rows" :key="label">
              <dt>{{ label }}</dt>
              <dd :class="{ 'val-empty': isEmptyVal(value) }">{{ value }}</dd>
            </div>
          </dl>
          <details v-if="group.id === 'usage' && !hasExtraTokens" class="extra-token-fold">
            <summary>多模态与预测明细（均未提供）</summary>
            <dl class="request-details">
              <div v-for="[label, value] in extraTokenRows" :key="label">
                <dt>{{ label }}</dt>
                <dd class="val-empty">{{ value }}</dd>
              </div>
            </dl>
          </details>
        </section>
      </div>

      <p class="field-note">未提供表示上游未返回该字段；缓存和推理是总量的明细，不重复相加。</p>

      <n-collapse v-if="record.usageDetails" class="usage-raw">
        <n-collapse-item title="上游原始用量 JSON" name="usage">
          <pre>{{ JSON.stringify(record.usageDetails, null, 2) }}</pre>
        </n-collapse-item>
      </n-collapse>
    </div>
  </div>

  <!-- 窄屏抽屉模式 -->
  <n-drawer v-else-if="!inline" class="console-drawer" :show="show" :width="580" @update:show="emit('update:show', $event)">
    <n-drawer-content title="请求详情" closable :native-scrollbar="false">
      <template v-if="record">
        <div class="request-detail-summary">
          <div class="request-detail-status">
            <n-tag :type="record.ok ? 'success' : record.errorCode === 'client_disconnected' ? 'warning' : 'error'" size="small" :bordered="false">
              {{ requestResult(record) }}
            </n-tag>
            <span class="http-code-pill">HTTP {{ record.status }}</span>
            <span v-if="record.finishReason" class="muted">{{ finishReasonLabel(record.finishReason) }}</span>
          </div>
          <div class="request-detail-id">
            <code :title="record.id">{{ record.id }}</code>
            <n-button quaternary size="small" aria-label="复制请求 ID" title="复制请求 ID" @click="copyId">
              <template #icon><n-icon :component="Copy" /></template>
            </n-button>
          </div>
        </div>

        <p v-if="record.errorCode" class="request-error-explanation">{{ errorExplanation(record.errorCode, record.status) }}</p>

        <div v-if="waterfall" class="latency-waterfall">
          <div class="waterfall-head">
            <span>响应耗时分解</span>
            <strong>总计 {{ duration(waterfall.total) }}</strong>
          </div>
          <div class="waterfall-track" aria-hidden="true">
            <span v-if="waterfall.ttft != null" class="wf-ttft" :style="{ width: `${waterfall.ttftPct}%` }" />
            <span class="wf-stream" :style="{ width: `${waterfall.restPct}%` }" />
          </div>
          <div class="waterfall-legend">
            <span v-if="waterfall.ttft != null"><i class="dot-ttft" />首字等待 {{ duration(waterfall.ttft) }}</span>
            <span><i class="dot-stream" />{{ waterfall.ttft != null ? `生成传输 ${duration(waterfall.rest)}` : '全程耗时' }}</span>
          </div>
        </div>

        <section v-if="record.attempts?.length" class="request-detail-group attempts-box">
          <h3>路由尝试链路 ({{ record.attempts.length }})</h3>
          <ol class="attempts-timeline">
            <li v-for="(attempt, index) in record.attempts" :key="index" class="attempt-node">
              <div class="attempt-top">
                <strong>{{ attempt.providerName }}</strong>
                <span :class="['attempt-code', attempt.status >= 200 && attempt.status < 300 ? 'ok' : 'err']">HTTP {{ attempt.status }}</span>
                <span class="muted">{{ duration(attempt.durationMs) }}</span>
              </div>
              <div v-if="attempt.errorCode" class="attempt-err">{{ errorLabel(attempt.errorCode, attempt.status) }}</div>
            </li>
          </ol>
        </section>

        <div class="request-detail-sections">
          <section v-for="group in groups" :key="group.id" class="request-detail-group">
            <h3>{{ group.name }}</h3>
            <dl class="request-details">
              <div v-for="[label, value] in group.rows" :key="label">
                <dt>{{ label }}</dt>
                <dd :class="{ 'val-empty': isEmptyVal(value) }">{{ value }}</dd>
              </div>
            </dl>
            <details v-if="group.id === 'usage' && !hasExtraTokens" class="extra-token-fold">
              <summary>多模态与预测明细（均未提供）</summary>
              <dl class="request-details">
                <div v-for="[label, value] in extraTokenRows" :key="label">
                  <dt>{{ label }}</dt>
                  <dd class="val-empty">{{ value }}</dd>
                </div>
              </dl>
            </details>
          </section>
        </div>

        <p class="field-note">未提供表示上游未返回该字段；缓存和推理是总量的明细，不重复相加。</p>

        <n-collapse v-if="record.usageDetails" class="usage-raw">
          <n-collapse-item title="上游原始用量 JSON" name="usage">
            <pre>{{ JSON.stringify(record.usageDetails, null, 2) }}</pre>
          </n-collapse-item>
        </n-collapse>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
