import { workbuddy } from './workbuddy/config.js';
import { openrouter } from './openrouter/config.js';
import { zai } from './zai/config.js';
import { doubao } from './doubao/config.js';
import { cloudflare } from './cloudflare/config.js';

// 新渠道在这里注册独立配置，转发实现注册在同目录的 index.js。
export const definitions = { workbuddy, openrouter, zai, doubao, cloudflare };
