import { workbuddy } from './workbuddy/config.js';
import { openrouter } from './openrouter/config.js';
import { zai } from './zai/config.js';

// 新渠道在这里注册独立配置，转发实现注册在同目录的 index.js。
export const definitions = { workbuddy, openrouter, zai };
