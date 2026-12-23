import { createReadStream, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defaultClientConditions, type Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { withCsp } from './src/project/csp'

const dir = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** Lets the networks use several processor threads. Hosts without these headers get them from public/sw.js. */
const isolation = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }

/** WebAssembly runtimes that their libraries load by URL. Served from this site, never from a CDN. */
const RUNTIMES: Record<string, string> = Object.fromEntries([
  ...['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm'].map((f) => [`runtime/${f}`, `node_modules/@mediapipe/tasks-vision/wasm/${f}`]),
  ...['simd-threaded', 'simd-threaded.asyncify'].flatMap((n) => ['mjs', 'wasm'].map((e) => [`runtime/ort-wasm-${n}.${e}`, `node_modules/onnxruntime-web/dist/ort-wasm-${n}.${e}`])),
])

const runtimes = (): Plugin => ({
  name: 'runtimes',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const file = RUNTIMES[(request.url ?? '').split('?')[0].replace(/^\//, '')]
      if (!file) return next()
      response.setHeader('content-type', file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
      response.setHeader('content-length', statSync(dir(file)).size)
      // helper threads start from these files, and browsers block them without the same headers
      for (const [name, value] of Object.entries(isolation)) response.setHeader(name, value)
      createReadStream(dir(file)).pipe(response)
    })
  },
  generateBundle() {
    for (const [fileName, file] of Object.entries(RUNTIMES)) this.emitFile({ type: 'asset', fileName, source: readFileSync(dir(file)) })
  },
})

export default defineConfig({
  // Relative URLs let the same build run at a domain root, under a GitHub Pages
  // sub-path, or from any static file host.
  base: './',
  // the policy belongs to the build alone, because the development server needs inline scripts
  plugins: [react(), runtimes(), { name: 'csp', apply: 'build', transformIndexHtml: withCsp }],
  resolve: {
    alias: { '@': dir('./src'), '@vendor': dir('./vendor') },
    // ONNX Runtime then loads its WebAssembly from RUNTIMES instead of bundling a second copy
    conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions],
  },
  worker: { format: 'es' },
  build: { target: 'es2023', chunkSizeWarningLimit: 1600, sourcemap: false },
  server: { port: 5173, headers: isolation, watch: { ignored: ['**/.sources/**', '**/.work/**'] } },
  preview: { headers: isolation },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
