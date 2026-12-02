interface PlaygroundRequest {
  keyId: string; providerId: string | null; model: string; stream: boolean
  max_tokens: number; messages: { role: string; content: string }[]
}

// 保留原生响应流，界面按事件增量展示正文和用量。
export async function sendPlayground(body: PlaygroundRequest, signal: AbortSignal) {
  const response = await fetch('/api/playground', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify(body) })
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    if (response.status === 401 && result?.error?.type === 'authentication_required') window.dispatchEvent(new Event('session-expired'))
    throw new Error(result?.error?.message || `请求失败（${response.status}）`)
  }
  return response
}
