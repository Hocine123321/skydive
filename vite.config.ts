import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// The browser demo built by `pnpm build` is the same React renderer that the
// Electron app uses. Its entry is the root index.html, so static hosts and the
// FreeMilk preview serve it straight from `dist/` without a server.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true
  }
})
