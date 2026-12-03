<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NDrawer, NDrawerContent, NIcon, NTag, NCollapse, NCollapseItem, useMessage } from 'naive-ui'
import { Copy } from '@vicons/tabler'
import { copy } from '@/utils/clipboard'
import type { UsageRecord } from '@/types'
import { date, duration, money, number, rate } from '@/utils/format'
import { errorLabel, errorExplanation, finishReasonLabel, requestResult } from '@/utils/request-status'
const props = defineProps<{ show: boolean; record: UsageRecord | null }>()
const emit = defineEmits<{ 'update:show': [boolean] }>()
const message = useMessage()
async function copyId() { if (!props.record) return; try { await copy(props.record.id); message.success('请求 ID 已复制') } catch (e) { message.error((e as Error).message) } }
const token = (value?: number | null) => value == null ? '未提供' : number(value)
const cost = (value?: number | null) => value == null ? '未提供' : money(value)
const groups = computed(() => {
  const r = props.record
  if (!r) return []
  const cacheRatio = r.cacheHitRate ?? (r.cachedTokens != null && r.promptTokens ? r.cachedTokens / r.promptTokens : null)
  return [
    { name: '请求', rows: [
      ['时间', date(r.ts)], ['状态码', String(r.status)], ['渠道', r.providerName || '—'], ['密钥名称', r.keyName || '—'],
      ['模型', r.model || '—'], ['上游模型', r.upstreamModel || '—'], ['耗时', duration(r.durationMs)], ['首字延迟', duration(r.firstTokenMs)],
      ['结束原因', finishReasonLabel(r.finishReason)], ['响应方式', r.stream ? '流式' : '非流式'],
      ['来源', r.source === 'probe' ? '模型检测' : r.source === 'playground' ? '在线调试' : '客户端'],
    ] },
    { name: '用量', rows: [
      ['输入 Tokens', token(r.promptTokens)], ['输出 Tokens', token(r.completionTokens)], ['推理 Tokens', token(r.reasoningTokens)], ['总 Tokens', token(r.totalTokens)],
      ['缓存读取 Tokens', token(r.cachedTokens)], ['缓存写入 Tokens', token(r.cacheWriteTokens)], ['缓存命中率', cacheRatio == null ? '未提供' : rate(cacheRatio)],
      ['输入音频 Tokens', token(r.inputAudioTokens)], ['输入图像 Tokens', token(r.inputImageTokens)], ['输出音频 Tokens', token(r.outputAudioTokens)],
      ['采纳预测 Tokens', token(r.acceptedPredictionTokens)], ['未采纳预测 Tokens', token(r.rejectedPredictionTokens)],
    ] },
    { name: '费用', rows: [
      ['费用（USD）', cost(r.cost)], ['上游成本（USD）', cost(r.upstreamCost)], ['输入成本（USD）', cost(r.inputCost)], ['输出成本（USD）', cost(r.outputCost)], ['Credit', token(r.credit)],
    ] },
    { name: '参数与追踪', rows: [
      ['消息条数', token(r.messageCount)], ['输出上限', token(r.maxTokens)], ['Temperature', token(r.temperature)],
      ['客户端 IP', r.client || '—'], ['错误原因', errorLabel(r.errorCode, r.status)], ['错误码', r.errorCode || '—'], ['请求 ID', r.id], ['上游响应 ID', r.upstreamResponseId || '—'],
    ] },
  ]
})
</script>

<template>
  <n-drawer class="console-drawer" :show="show" :width="620" @update:show="emit('update:show', $event)"><n-drawer-content title="请求详情" closable :native-scrollbar="false">
    <div v-if="record" class="request-detail-summary">
      <div class="request-detail-status"><n-tag :type="record.ok ? 'success' : record.errorCode === 'client_disconnected' ? 'warning' : 'error'" size="small" :bordered="false">{{ requestResult(record) }}</n-tag><span v-if="record.finishReason" class="muted">{{ finishReasonLabel(record.finishReason) }}</span></div>
      <div class="request-detail-id"><code :title="record.id">{{ record.id }}</code><n-button quaternary size="small" aria-label="复制请求 ID" title="复制请求 ID" @click="copyId"><template #icon><n-icon :component="Copy" /></template></n-button></div>
    </div>
    <p v-if="record?.errorCode" class="request-error-explanation">{{ errorExplanation(record.errorCode, record.status) }}</p>
    <div v-if="record" class="request-detail-sections">
      <section v-for="group in groups" :key="group.name" class="request-detail-group"><h3>{{ group.name }}</h3><dl class="request-details"><div v-for="[label, value] in group.rows" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div></dl></section>
    </div>
    <p class="field-note">未提供表示上游未返回该字段；缓存和推理是总量的明细，不重复相加。</p>
    <n-collapse v-if="record?.usageDetails" class="usage-raw"><n-collapse-item title="上游用量明细" name="usage"><pre>{{ JSON.stringify(record.usageDetails, null, 2) }}</pre></n-collapse-item></n-collapse>
    <section v-if="record?.attempts?.length" class="request-detail-group"><h3>渠道尝试</h3><dl v-for="(attempt, index) in record.attempts" :key="index" class="request-details"><div><dt>渠道</dt><dd>{{ attempt.providerName }}</dd></div><div><dt>状态码</dt><dd>{{ attempt.status }}</dd></div><div><dt>耗时</dt><dd>{{ duration(attempt.durationMs) }}</dd></div><div><dt>错误原因</dt><dd>{{ errorLabel(attempt.errorCode, attempt.status) }}</dd></div></dl></section>
  </n-drawer-content></n-drawer>
</template>
