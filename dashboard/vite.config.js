import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { loadConfig } from './server/config.js'

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { uebersicht: fileURLToPath(new URL('./src/widgets/uebersicht-shim.js', import.meta.url)) } },
  server: command === 'serve' ? {
    host: '127.0.0.1',
    proxy: { '/api': `http://127.0.0.1:${loadConfig(undefined, process.env.DISPATCH_CONFIG_LOCAL).port}` },
  } : undefined,
}))
