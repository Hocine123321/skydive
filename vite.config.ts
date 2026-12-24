import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// The browser demo built by `pnpm build` is the same React renderer that the
// Electron app uses. Without the preload bridge it runs the built-in fixture
// desktop, so the UI can be previewed on any device.
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true
  }
})
