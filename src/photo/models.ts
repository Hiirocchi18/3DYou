import { assetUrl, fetchBytes } from '@/core/load'

/**
 * The networks that read the photo. All of them are served from this site and run on this device. Large
 * files are split so that ordinary static hosts accept them. Sources and licences: public/models/README.md.
 */
export const MODELS = {
  pose: { files: ['pose.0', 'pose.1'], bytes: 30_664_242 },
  face: { files: ['face.task'], bytes: 3_758_596 },
  hand: { files: ['hand.task'], bytes: 7_819_105 },
  classes: { files: ['classes.tflite'], bytes: 16_371_837 },
  matte: { files: ['matte.onnx'], bytes: 6_698_272 },
  normals: { files: ['normals.0', 'normals.1', 'normals.2', 'normals.3'], bytes: 80_644_355 },
} as const
export type ModelName = keyof typeof MODELS

/** Bump when a model file changes, so that browsers drop their stored copy. */
const STORE = '3dyou-models-1'

const loading = new Map<ModelName, Promise<Uint8Array<ArrayBuffer>>>()

async function part(url: string, onBytes: (n: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  // private windows may refuse storage; the app then simply downloads again next time
  const store = typeof caches === 'undefined' ? null : await caches.open(STORE).catch(() => null)
  const hit = await store?.match(url)
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer())
    onBytes(bytes.length)
    return bytes
  }
  const bytes = await fetchBytes(url, onBytes)
  await store?.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {})
  return bytes
}

/** Fetches a model once per session and keeps it in the browser's storage for the next visit. */
export function loadModel(name: ModelName, onBytes?: (loaded: number, total: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  let model = loading.get(name)
  if (!model) {
    const { files, bytes: total } = MODELS[name]
    const loaded = files.map(() => 0)
    model = Promise.all(
      files.map((file, i) =>
        part(assetUrl(`models/${file}`), (n) => {
          loaded[i] = n
          onBytes?.(loaded.reduce((a, b) => a + b), total)
        }),
      ),
    ).then((parts) => {
      if (parts.length === 1) return parts[0]
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
      let at = 0
      for (const p of parts) {
        all.set(p, at)
        at += p.length
      }
      return all
    })
    model.catch(() => loading.delete(name))
    loading.set(name, model)
  }
  return model
}

/** Models already stored on this device, so the start screen can say what still has to be downloaded. */
export async function storedModels(): Promise<Set<ModelName>> {
  const found = new Set<ModelName>()
  try {
    const store = await caches.open(STORE)
    for (const name of Object.keys(MODELS) as ModelName[]) {
      const hits = await Promise.all(MODELS[name].files.map((file) => store.match(assetUrl(`models/${file}`))))
      if (hits.every(Boolean)) found.add(name)
    }
  } catch {
    // storage is not available
  }
  return found
}
