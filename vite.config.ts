import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const dir = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  // Relative URLs let the same build run at a domain root, under a GitHub Pages
  // sub-path, or from any static file host.
  base: './',
  plugins: [react()],
  resolve: { alias: { '@': dir('./src'), '@vendor': dir('./vendor') } },
  worker: { format: 'es' },
  build: { target: 'es2023', chunkSizeWarningLimit: 1600, sourcemap: false },
  server: { port: 5173 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
