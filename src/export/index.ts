/** Turns the avatar on the stage into files for other programs. */
import type { AvatarSpec } from '@/avatar/spec'
import type { FittedGarment, Scan } from '@/avatar/types'
import { connect, transfer, type Client } from '@/core/rpc'
import { HAIR_EXPORTS, type HairView } from '@/hair'
import type { Stance } from '@/fit/shoeStance'
import type { AvatarView, Stage } from '@/render'
import { zipSync } from 'fflate'
import { Collector, type CollectOptions, type Draft } from './collect'
import type { FileKind, handlers } from './handlers'
import type { PictureJob } from './pictures'
import { plainName } from './posed'

export { CREDITS, type Credit } from './credits'

export interface ExportSource {
  stage: Stage
  view: AvatarView
  hair: HairView | null
  spec: AvatarSpec
  scan: Scan | null
  /** How the shoes make the avatar stand. Movements are made for flat feet. */
  stance?: Stance
  /** What is worn. Skirts and coats among it move in the file as on the stage. */
  garments?: readonly FittedGarment[]
}

export interface ModelOptions {
  /** Clip ids to bake in. The current pose is always part of the file. */
  clips: string[]
  /** Morph targets for the 52 face units. */
  face: boolean
  hair: boolean
  /** Longest side of textures in pixels. */
  texture: 1024 | 2048 | 4096
  /** Height of a printed figure in millimetres, 180 when left out. */
  printHeight?: number
}

export interface ExportFormat {
  id: string
  label: string
  /** Where the file can be used, in plain words. */
  hint: string
  extension: string
  kind: 'model' | 'hair' | 'image' | 'video'
  run: (source: ExportSource, options: ModelOptions, onProgress?: (share: number) => void, signal?: AbortSignal) => Promise<Blob>
}

type Progress = (share: number) => void
/** Share of the work that happens before the worker takes over. */
const DRAWN = 0.7

/** A worker for one job. It is closed afterwards, because it holds hundreds of megabytes while it works. */
async function inWorker<T>(signal: AbortSignal | undefined, work: (call: Client<typeof handlers>) => Promise<T>): Promise<T> {
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' })
  // stopping the worker is the only way to interrupt the encoder of a large picture
  let stop: (reason: unknown) => void = () => undefined
  const stopped = new Promise<never>((_, reject) => (stop = reject))
  const abort = () => stop(new DOMException('Cancelled', 'AbortError'))
  signal?.addEventListener('abort', abort, { once: true })
  worker.addEventListener('error', () => stop(new Error('The file could not be written. There may not be enough memory: try smaller textures.')), { once: true })
  try {
    signal?.throwIfAborted()
    return await Promise.race([work(connect<typeof handlers>(worker)), stopped])
  } finally {
    signal?.removeEventListener('abort', abort)
    worker.terminate()
  }
}

const buffersOf = (jobs: PictureJob[]) => [...new Set(jobs.flatMap(({ data, covered }) => [data.buffer, ...(covered ? [covered.buffer] : [])]))]

function collect(source: ExportSource, options: CollectOptions, onProgress: Progress, signal?: AbortSignal): Promise<Draft> {
  return new Collector(source, options, (share) => onProgress(share * DRAWN / 0.8), signal).collect()
}

const file = (kind: FileKind, still: boolean): ExportFormat['run'] => async (source, options, onProgress = () => undefined, signal) => {
  const draft = await collect(source, { ...options, ...(still ? { face: false, clips: [] } : { moves: true }) }, onProgress, signal)
  return inWorker(signal, (call) => call('file', transfer({ kind, draft }, buffersOf(draft.pictures)), { onProgress: (share) => onProgress(DRAWN + (1 - DRAWN) * share), signal }))
}

async function print(source: ExportSource, options: ModelOptions, onProgress: Progress = () => undefined, signal?: AbortSignal): Promise<Blob> {
  const draft = await collect(source, { texture: 1024, hair: options.hair, face: false, clips: [], whole: true, bare: true }, (share) => onProgress(share * 0.2), signal)
  const height = Math.min(2500, Math.max(20, options.printHeight ?? 180))
  return inWorker(signal, (call) => call('print', { draft, height }, { onProgress: (share) => onProgress(0.15 + 0.85 * share), signal }))
}

async function textures(source: ExportSource, options: ModelOptions, onProgress: Progress = () => undefined, signal?: AbortSignal): Promise<Blob> {
  const draft = await collect(source, { texture: options.texture, hair: false, face: false, clips: [] }, onProgress, signal)
  // the small pictures of teeth, lashes and shades belong to their meshes and are of little use alone
  const jobs = draft.pictures.filter(({ name }) => !/^(Teeth|Tongue|Brows|Eye shade)/.test(name)).map((job) => ({ ...job, exact: true }))
  const files = await inWorker(signal, (call) => call('pictures', transfer({ jobs }, buffersOf(jobs)), { signal }))
  onProgress(1)
  return new Blob([zipSync(Object.fromEntries(files.map(({ name, bytes }) => [`${plainName(name)}.png`, [bytes, { level: 0 }] as [Uint8Array, { level: 0 }]]))) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}

/** Mesh2Hair's curve document as text. The entry in HAIR_EXPORTS hands out the object itself, which no file can hold. */
async function curves({ hair }: ExportSource): Promise<Blob> {
  const strands = hair?.strands()
  if (!strands?.count) throw new Error('This avatar wears no hair that could be exported.')
  const [{ serializeStrandCloudToJSON }, { toCloud }] = await Promise.all([import('@/hair/mesh2hair.js'), import('@/hair/exports')])
  // strands are already in metres where the body stands
  const made: unknown = serializeStrandCloudToJSON(toCloud(strands, 12000), null, 12000, null, 'blenderZUpMeters', 0.0165, null, null, { sourceMeshFrame: { normalizationScale: 1, normalizationOffset: [0, 0, 0] } })
  return new Blob([typeof made === 'string' ? made : JSON.stringify(made)], { type: 'application/json' })
}

/** What the export dialog offers besides pictures and films, which come from the stage itself. */
export const FORMATS: ExportFormat[] = [
  { id: 'glb', label: 'GLB', hint: 'The complete avatar with skeleton, face and movements, for Blender, Unity, Unreal, Godot and the web.', extension: 'glb', kind: 'model', run: file('glb', false) },
  { id: 'usdz', label: 'USDZ', hint: 'See the avatar in your room on an iPhone, iPad or Vision Pro. Stands still in the pose of now.', extension: 'usdz', kind: 'model', run: file('usdz', true) },
  { id: 'obj', label: 'OBJ', hint: 'Shape and textures in the pose of now, for ZBrush and other sculpting programs. A zip with all files.', extension: 'zip', kind: 'model', run: file('obj', true) },
  { id: 'stl', label: 'STL', hint: 'One closed, uncoloured body for a 3D printer, 18 cm tall, in the pose of now. Fine hair and thin edges get thicker. It needs supports.', extension: 'stl', kind: 'model', run: print },
  { id: 'textures', label: 'Textures', hint: 'Skin, eyes and clothes as PNG pictures for painting over: colour, relief, and gloss.', extension: 'zip', kind: 'image', run: textures },
  ...HAIR_EXPORTS.map((format): ExportFormat => (format.id === 'json' ? { ...format, run: curves } : format)),
]

/** Offers a file for saving under a clean name. */
export function download(blob: Blob, name: string, extension: string): void {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: `${name.trim().replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, '-') || 'avatar'}.${extension}` })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
