import { download } from '@/utils/file'

export async function exportRequests(query: string) {
  const response = await fetch('/api/requests/export?' + query, { credentials: 'same-origin', signal: AbortSignal.timeout(120000) })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (response.status === 401 && body?.error?.type === 'authentication_required') window.dispatchEvent(new Event('session-expired'))
    throw new Error(body?.error?.message || '导出失败')
  }
  download(await response.blob(), 'requests.csv', 'text/csv;charset=utf-8')
}

