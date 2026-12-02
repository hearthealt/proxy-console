import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export default defineConfig({
  plugins: [vue(), {
    name: 'protect-deployed-frontend',
    configResolved(config) {
      if (config.command !== 'build') return
      const root = resolve(config.root)
      for (let dir = resolve(root, config.build.outDir); ; dir = dirname(dir)) {
        if (existsSync(join(dir, '.managed-releases'))) throw new Error('该目录由发布脚本管理，请使用 npm run deploy:frontend，避免清理在线资源')
        if (dir === root || dirname(dir) === dir) break
      }
    },
  }],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5174, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8790' } },
  build: { emptyOutDir: true, chunkSizeWarningLimit: 700 },
})
