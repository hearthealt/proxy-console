const maxResponseLength = 256 * 1024
const maxTokenLength = 24000
const maxAccountIdLength = 2048
const controlCharacter = /[\x00-\x1f\x7f]/

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function responseData(raw: string, label: string) {
  if (raw.length > maxResponseLength) throw new Error(`${label}过长`)
  let response: Record<string, unknown> | undefined
  try { response = object(JSON.parse(raw.trim())) } catch { throw new Error(`${label}不是有效的 JSON`) }
  const data = object(response?.data)
  if (response?.code !== 0 || !data) throw new Error(`${label}缺少成功响应的数据`)
  return data
}

function accountId(value: unknown) {
  if (typeof value !== 'string' || value.length > maxAccountIdLength || controlCharacter.test(value)) return undefined
  return value.trim() || undefined
}

function tokenClaims(input: unknown, label: string, now: number) {
  const token = typeof input === 'string' ? input.trim() : ''
  if (token.length > maxTokenLength || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error(`${label} 缺失或格式不正确`)
  }
  let claims: Record<string, unknown> | undefined
  try {
    // 仅提取表单所需的声明；不验证签名，也不据此认定令牌可用。
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(payload), char => char.charCodeAt(0))
    claims = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch { throw new Error(`${label} 格式不正确`) }
  const subject = accountId(claims?.sub)
  const expiry = claims?.exp
  const expiresAt = typeof expiry === 'number' && Number.isSafeInteger(expiry) ? expiry * 1000 : NaN
  if (!subject || !Number.isFinite(new Date(expiresAt).getTime())) throw new Error(`${label} 缺少账号标识或到期时间`)
  if (expiresAt <= now) throw new Error(`${label} 已过期`)
  return { token, subject, expiresAt }
}

export function parseWorkBuddyCredentials(accountsJson: string, tokensJson: string, now = Date.now()) {
  const tokens = responseData(tokensJson, '令牌响应')
  if (tokens.tokenType !== undefined && tokens.tokenType !== 'Bearer') throw new Error('令牌响应不是 Bearer 类型')
  const access = tokenClaims(tokens.accessToken, 'Access Token', now)
  const refresh = tokenClaims(tokens.refreshToken, 'Refresh Token', now)
  if (access.subject !== refresh.subject) throw new Error('两个令牌不属于同一账号')

  const { accounts } = responseData(accountsJson, '账号列表')
  if (!Array.isArray(accounts)) throw new Error('账号列表缺少 accounts 数组')
  const matches = accounts.map(object).filter(account => account?.uid === access.subject)
  const account = matches[0]
  if (matches.length !== 1 || !account) throw new Error('账号列表中无法唯一匹配令牌账号')
  const rawUin = account.uin
  const uin = typeof rawUin === 'number' && Number.isSafeInteger(rawUin) && rawUin >= 0 ? String(rawUin) : accountId(rawUin)
  if (!uin && rawUin != null && rawUin !== '') throw new Error('账号的 UIN 格式不正确')

  return { accessToken: access.token, refreshToken: refresh.token, userId: access.subject, uin: uin ?? '', expiresAt: access.expiresAt }
}
