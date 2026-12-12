import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

declare const process: { env: Record<string, string | undefined> }
const target = process.env.PACEGATE_URL || 'http://127.0.0.1:8787'

// Relative base: the built dashboard works behind any path prefix.
// Routing is hash-based, so deep links never change the asset base.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: 'dist', sourcemap: false, assetsInlineLimit: 4096 },
  server: {
    proxy: {
      '/api': target,
      '/healthz': target,
    },
  },
})
