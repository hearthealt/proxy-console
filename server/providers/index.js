import { WorkBuddyAdapter } from './workbuddy/adapter.js';
import { OpenRouterAdapter } from './openrouter/adapter.js';
import { ZaiAdapter } from './zai/adapter.js';
import { DoubaoAdapter } from './doubao/adapter.js';
import { CloudflareAdapter } from './cloudflare/adapter.js';

export function createAdapters(transport, store) {
  return {
    workbuddy: new WorkBuddyAdapter(transport, store), openrouter: new OpenRouterAdapter(transport),
    zai: new ZaiAdapter(transport), doubao: new DoubaoAdapter(transport), cloudflare: new CloudflareAdapter(transport),
  };
}
