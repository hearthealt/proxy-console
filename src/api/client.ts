export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    ...init, credentials: 'same-origin',
    signal: AbortSignal.any([...(init.signal ? [init.signal] : []), AbortSignal.timeout(path === '/probes' ? 2700000 : path.includes('/refresh') ? 60000 : 30000)]),
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && body?.error?.type === 'authentication_required') window.dispatchEvent(new Event('session-expired'))
    throw new ApiError(body?.error?.message || `请求失败（${response.status}）`, response.status)
  }
  return body as T
}

export const mutate = <T>(path: string, method: string, body?: unknown) => api<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
