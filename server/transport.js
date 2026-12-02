import { fetch, ProxyAgent } from 'undici';

export class Transport {
  constructor(fetcher = fetch) { this.fetcher = fetcher; this.agents = new Map(); }
  request(provider, endpoint, options = {}) {
    let dispatcher;
    if (provider.proxy) {
      if (!this.agents.has(provider.proxy)) {
        // 限制长时间运行后积累的代理连接池数量。
        if (this.agents.size >= 32) {
          const [key, old] = this.agents.entries().next().value;
          this.agents.delete(key);
          old.close().catch(() => {});
        }
        this.agents.set(provider.proxy, new ProxyAgent(provider.proxy));
      }
      dispatcher = this.agents.get(provider.proxy);
    }
    return this.fetcher(provider.baseUrl.replace(/\/$/, '') + endpoint, { ...options, dispatcher, redirect: 'error' });
  }
  async close() { await Promise.allSettled([...this.agents.values()].map(agent => agent.close())); }
}
