import { requireThat } from '../../errors.js';

export const workbuddy = {
  label: 'WorkBuddy',
  defaults: {
    baseUrl: 'https://www.workbuddy.ai', timeoutMs: 600000,
    models: [
      { id: 'deepseek-v4.1-flash', upstream: 'deepseek-v4.1-flash' },
      { id: 'hy4flash-free', upstream: 'hy4flash-free' },
    ],
    accessToken: '', refreshToken: '', userId: '', uin: '', expiresAt: null,
    clientVersion: '5.11.7', userAgent: 'WorkBuddy/5.11.7 workbuddy-ai/5.11.7 CLI/2.176.0',
    systemPrompt: 'You are a helpful assistant.',
  },
  secrets: ['accessToken', 'refreshToken'],
  textFields: ['userId', 'uin', 'clientVersion', 'userAgent', 'systemPrompt'],
  headerFields: ['accessToken', 'refreshToken', 'userId', 'uin', 'userAgent', 'clientVersion'],
  capabilities: { discover: false, refresh: true },
  validate(p) { if (p.enabled) requireThat(p.accessToken && p.userId, '启用前请填写 Access Token 和用户 ID'); },
};
