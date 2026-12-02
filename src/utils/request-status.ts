import type { UsageRecord } from '@/types'

const reasons: Record<string, { label: string; message: string }> = {
  client_disconnected: { label: '客户端断开', message: '响应完成前客户端关闭了连接，常见于取消请求、客户端超时或网络中断。请检查客户端超时设置。' },
  upstream_timeout: { label: '上游超时', message: '上游未在配置时间内完成响应，请检查网络、出站代理和超时配置。' },
  upstream_error: { label: '上游错误', message: '上游返回错误或响应中断，请检查凭据、额度、模型和代理配置。' },
  invalid_request_error: { label: '请求不符合要求', message: '请检查模型映射、渠道启用状态、密钥权限、限流和请求格式。' },
  authentication_error: { label: '凭据无效', message: '请检查 API Key、渠道凭据和到期时间。' },
}

export const errorLabel = (code?: string) => code ? reasons[code]?.label || code : '—'
export const errorExplanation = (code?: string) => code ? reasons[code]?.message || '请根据状态码和错误码检查渠道配置。' : ''
export const requestResult = (record: UsageRecord) => record.ok ? '成功' : record.errorCode === 'client_disconnected' ? '已断开' : '失败'
const finishReasons: Record<string, string> = { stop: '正常结束', length: '达到输出上限', tool_calls: '调用工具', function_call: '调用函数', content_filter: '内容过滤' }
export const finishReasonLabel = (value?: string | null) => value ? finishReasons[value] || value : '—'
