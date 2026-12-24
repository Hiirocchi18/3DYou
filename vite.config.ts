import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defaultClientConditions, type Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { withCsp } from './src/project/csp.ts'

const dir = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** Lets the networks use several processor threads. Hosts without these headers get them from public/sw.js. */
const isolation = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }

/** WebAssembly runtimes that their libraries load by URL. Served from this site, never from a CDN. */
const RUNTIMES: Record<string, () => Uint8Array | string> = Object.fromEntries([
  ...['js', 'wasm'].map((end) => [`runtime/vision_wasm_module_internal.${end}`, file(`node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.${end}`)]),
  ...['mjs', 'wasm'].map((end) => [`runtime/ort-wasm-simd-threaded.${end}`, file(`node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.${end}`)]),
  ...split('ort-wasm-simd-threaded.asyncify'),
])

function file(path: string): () => Uint8Array {
  return () => readFileSync(dir(path))
}

/**
 * The runtime for graphics processors is larger than the 25 MB that many static hosts allow for one file. It is served
 * in two halves, and a small module under the name the library asks for puts them together. The library's own module
 * stays as it is, under another name, and starts its helper threads by itself.
 */
function split(name: string): [string, () => Uint8Array | string][] {
  const whole = file(`node_modules/onnxruntime-web/dist/${name}.wasm`)
  const half = (i: number) => () => {
    const bytes = whole()
    const middle = Math.ceil(bytes.length / 2)
    return i ? bytes.subarray(middle) : bytes.subarray(0, middle)
  }
  return [
    [`runtime/${name}.mjs`, () => joined(name)],
    [`runtime/${name}.core.mjs`, file(`node_modules/onnxruntime-web/dist/${name}.mjs`)],
    [`runtime/${name}.wasm.0`, half(0)],
    [`runtime/${name}.wasm.1`, half(1)],
  ]
}

const joined = (name: string) => `import start from './${name}.core.mjs'

const part = async (i) => {
  const response = await fetch(new URL(\`./${name}.wasm.\${i}\`, import.meta.url))
  if (!response.ok) throw new Error(\`The runtime could not be loaded (\${response.status}).\`)
  return response.arrayBuffer()
}

export default async (options) => {
  const parts = await Promise.all([part(0), part(1)])
  return start({ ...options, wasmBinary: new Uint8Array(await new Blob(parts).arrayBuffer()) })
}
`

const runtimes = (): Plugin => ({
  name: 'runtimes',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const name = (request.url ?? '').split('?')[0].replace(/^\//, '')
      const content = RUNTIMES[name]?.()
      if (content === undefined) return next()
      response.setHeader('content-type', name.endsWith('.wasm') ? 'application/wasm' : name.endsWith('js') ? 'text/javascript' : 'application/octet-stream')
      response.setHeader('content-length', Buffer.byteLength(content))
      // helper threads start from these files, and browsers block them without the same headers
      for (const [header, value] of Object.entries(isolation)) response.setHeader(header, value)
      response.end(content)
    })
  },
  generateBundle() {
    for (const [fileName, content] of Object.entries(RUNTIMES)) this.emitFile({ type: 'asset', fileName, source: content() })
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
