import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { Store } from './store.js';
import { Metrics } from './metrics.js';
import { Transport } from './transport.js';
import { createAdapters } from './providers/index.js';
import { Gateway } from './gateway.js';
import { createApp } from './app.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
config({ path: path.join(root, '.env'), quiet: true });
const directory = path.resolve(root, process.env.DATA_DIR || 'data');
const store = new Store(directory), metrics = new Metrics(directory), transport = new Transport();
const adapters = createAdapters(transport, store), gateway = new Gateway(store, metrics, adapters);
const app = createApp({ store, metrics, gateway, adapters, dist: path.join(root, 'dist') });
// 后台只检查到期时间，备份逻辑由配置存储统一触发；空闲时也能定期备份。
const backupTimer = setInterval(() => store.afterSave?.(), 60000);
backupTimer.unref();
const server = http.createServer(app);
server.requestTimeout = 60000;
server.headersTimeout = 15000;
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? '端口已占用，请修改新项目的 PORT' : '管理服务启动失败，请检查监听地址和权限');
  process.exitCode = 1;
});
server.listen(Number(process.env.PORT || 8790), process.env.HOST || '127.0.0.1', () => {
  console.log(`管理页面：http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 8790}`);
});
