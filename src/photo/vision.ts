/**
 * Runs every network that looks at the photo and returns one consistent reading. Made for a module worker
 * (vision.worker.ts). Nothing here sends data anywhere: models and runtimes come from this site.
 */
import type { InferenceSession, Tensor } from 'onnxruntime-web'
import type { HandLandmarker, ImageSegmenter, NormalizedLandmark, PoseLandmarkerResult } from '@mediapipe/tasks-vision'
import type { FaceUnit } from '@/body/sliders'
import { FACE_UNITS } from '@/body/sliders'
import { guidedFilter, resizePlane, type Plane, type Rgba } from '@/core/image'
import { assetUrl } from '@/core/load'
import { DOUBT, eachOnce, giveHands, ownHands, reachFor, withArmsOf, type FoundHand, type Hands } from './arms'
import { withRoom } from './hat'
import { leatherIn } from './leather'
import { mendCutout, withLimbs } from './mend'
import { loadModel } from './models'
import { belowFace } from './portrait'
import { pixelsPerMetre } from './scale'
import type { ClassMap, Crop, Detail, FaceResult, NormalMap, PersonBox, Portrait, PosePoint, Reading } from './types'

export type VisionStep = 'person' | 'outline' | 'face' | 'hands' | 'classes' | 'surface'
export type OnStep = (step: VisionStep, share: number) => void

const BODY_SIZE = 1024
const HEAD_SIZE = 768
/** Longest side of the part of the photo that textures are taken from: the whole person, and only the head. */
const DETAIL_SIZE = 4096
const PORTRAIT_SIZE = 2400
/** Side of the square around a head, as a multiple of the distance from chin to forehead. */
const HEADROOM = 2.75

// ---------- pixels ----------

type Source = ImageBitmap | OffscreenCanvas

/** Cuts a square out of the photo. Pixels beyond the edge repeat the border, as the networks expect. */
function cut(photo: Source, crop: Crop, size: number): { canvas: OffscreenCanvas; image: Rgba } {
  const canvas = new OffscreenCanvas(size, size)
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  g.imageSmoothingQuality = 'high'
  const k = size / (2 * crop.half)
  const x = (crop.half - crop.cx) * k
  const y = (crop.half - crop.cy) * k
  const w = photo.width * k
  const h = photo.height * k
  g.drawImage(photo, x, y, w, h)
  const left = Math.max(0, Math.ceil(x))
  const top = Math.max(0, Math.ceil(y))
  const right = Math.min(size, Math.floor(x + w))
  const bottom = Math.min(size, Math.floor(y + h))
  if (left > 0) g.drawImage(canvas, left, 0, 1, size, 0, 0, left, size)
  if (right < size) g.drawImage(canvas, right - 1, 0, 1, size, right, 0, size - right, size)
  if (top > 0) g.drawImage(canvas, 0, top, size, 1, 0, 0, size, top)
  if (bottom < size) g.drawImage(canvas, 0, bottom - 1, size, 1, 0, bottom, size, size - bottom)
  return { canvas, image: g.getImageData(0, 0, size, size) }
}

/** The part of the photo around the person, at the photo's own sharpness. */
function closeUp(photo: Source, left: number, top: number, right: number, bottom: number, most = DETAIL_SIZE): Detail {
  const margin = Math.max(right - left, bottom - top) * 0.03
  const x = Math.max(0, Math.floor(left - margin))
  const y = Math.max(0, Math.floor(top - margin))
  const w = Math.min(photo.width, Math.ceil(right + margin)) - x
  const h = Math.min(photo.height, Math.ceil(bottom + margin)) - y
  const scale = Math.min(1, most / Math.max(w, h))
  const canvas = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale))
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  g.imageSmoothingQuality = 'high'
  g.drawImage(photo, x, y, w, h, 0, 0, canvas.width, canvas.height)
  return { x, y, scale: canvas.width / w, image: g.getImageData(0, 0, canvas.width, canvas.height) }
}

/** Planar RGB (or BGR) tensor data from an RGBA image. */
function planar({ data, width, height }: Rgba, scale: number, shift: number, bgr = false): Float32Array {
  const n = width * height
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = data[i * 4 + (bgr ? 2 - c : c)] * scale + shift
  return out
}

/** 1 in the middle of a tile, falling to 0 at its border, for seamless joins. */
const feather = (x: number, y: number, size: number) => {
  const edge = Math.min(x, y, size - 1 - x, size - 1 - y) / (size * 0.12)
  return Math.min(1, Math.max(0, edge))
}

// ---------- runtimes ----------

type Vision = typeof import('@mediapipe/tasks-vision')
type Files = Awaited<ReturnType<Vision['FilesetResolver']['forVisionTasks']>>
let mediapipe: Promise<{ api: Vision; files: Files; factory: unknown }> | undefined

/**
 * MediaPipe expects its loader script to set a global before every network, and removes it afterwards. In a
 * module worker the script runs only once, so the global is kept here and handed over each time.
 */
async function mediapipeTask<T>(create: (api: Vision, files: Files) => Promise<T>): Promise<T> {
  const scope = self as unknown as { ModuleFactory?: unknown }
  mediapipe ??= (async () => {
    const api = await import('@mediapipe/tasks-vision')
    const found = await api.FilesetResolver.forVisionTasks(assetUrl('runtime'), true)
    await import(/* @vite-ignore */ found.wasmLoaderPath)
    return { api, files: { ...found, wasmLoaderPath: '' }, factory: scope.ModuleFactory }
  })()
  const { api, files, factory } = await mediapipe
  scope.ModuleFactory = factory
  return create(api, files)
}

interface Ort {
  api: typeof import('onnxruntime-web')
  provider: 'webgpu' | 'wasm'
}
let ort: Promise<Ort> | undefined

/** A real graphics processor runs the large network about twenty times faster than WebAssembly. */
async function hasGpu(): Promise<boolean> {
  try {
    const info = (await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }))?.info
    return !!info && !info.isFallbackAdapter && !/swiftshader/i.test(info.architecture)
  } catch {
    return false
  }
}

const runtime = (): Promise<Ort> =>
  (ort ??= (async () => {
    const provider = (await hasGpu()) ? 'webgpu' : 'wasm'
    const api = (provider === 'webgpu' ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm')) as typeof import('onnxruntime-web')
    api.env.wasm.wasmPaths = assetUrl('runtime/')
    api.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(8, Math.max(1, (navigator.hardwareConcurrency ?? 2) - 1)) : 1
    api.env.logLevel = 'error'
    return { api, provider }
  })())

const sessions = new Map<string, Promise<InferenceSession>>()
const session = (name: 'matte' | 'normals') => {
  let s = sessions.get(name)
  if (!s) {
    s = Promise.all([runtime(), loadModel(name)]).then(([{ api, provider }, bytes]) => api.InferenceSession.create(bytes, { executionProviders: [provider], graphOptimizationLevel: 'all' }))
    s.catch(() => sessions.delete(name))
    sessions.set(name, s)
  }
  return s
}

async function run(name: 'matte' | 'normals', data: Float32Array, dims: number[]): Promise<{ data: Float32Array; dims: readonly number[] }> {
  const { api } = await runtime()
  const s = await session(name)
  const input = new api.Tensor('float32', data, dims)
  const result = await s.run({ [s.inputNames[0]]: input })
  const output = result[s.outputNames[0]] as Tensor
  const values = (await output.getData()) as Float32Array
  output.dispose()
  input.dispose()
  return { data: values, dims: output.dims }
}

// ---------- single networks ----------

async function findPeople(canvas: OffscreenCanvas, count: number): Promise<PoseLandmarkerResult> {
  const model = await loadModel('pose')
  const task = await mediapipeTask((api, files) => api.PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: model.slice(), delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: count }))
  try {
    return task.detect(canvas)
  } finally {
    task.close()
  }
}

/** The network that finds hands. To be closed after use. */
async function openHands(count: number): Promise<HandLandmarker> {
  const model = await loadModel('hand')
  return mediapipeTask((api, files) => api.HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: model.slice(), delegate: 'CPU' }, runningMode: 'IMAGE', numHands: count }))
}

function handsIn(task: HandLandmarker, photo: Source, crop: Crop, size: number): FoundHand[] {
  const { landmarks, handedness } = task.detect(cut(photo, crop, size).canvas)
  return landmarks.map((marks, i) => {
    const points = new Float32Array(21 * 3)
    marks.forEach((p, k) => {
      const [x, y] = placeIn(crop, p.x, p.y)
      points.set([x, y, p.z * 2 * crop.half], k * 3)
    })
    return { points, side: handedness[i][0].categoryName === 'Left' ? ('l' as const) : ('r' as const), score: handedness[i][0].score }
  })
}

async function matteOf(image: Rgba): Promise<Plane> {
  const { width: w, height: h } = image
  const { data } = await run('matte', planar(image, 1 / 127.5, -1), [1, 3, h, w])
  return { width: w, height: h, data }
}

/** Outline of the person in a square of the photo, on the pixels of `size`. The network looks at `seen` pixels. */
async function outlineIn(photo: Source, crop: Crop, size: number, seen: number): Promise<Plane> {
  const matte = resizePlane(await matteOf(cut(photo, crop, seen).image), size, size)
  for (let i = 0; i < matte.data.length; i++) matte.data[i] = Math.min(1, Math.max(0, matte.data[i]))
  return matte
}

/** Landmarks and expression of the face in a square of the photo, or null when there is none. */
async function faceIn(photo: Source, crop: Crop): Promise<FaceResult | null> {
  const model = await loadModel('face')
  const task = await mediapipeTask((api, files) =>
    api.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: model.slice(), delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 1, outputFaceBlendshapes: true }),
  )
  const { faceLandmarks, faceBlendshapes } = task.detect(cut(photo, crop, 768).canvas)
  task.close()
  if (!faceLandmarks.length) return null
  const points = new Float32Array(478 * 3)
  faceLandmarks[0].forEach((p, i) => points.set([crop.cx + (p.x * 2 - 1) * crop.half, crop.cy + (p.y * 2 - 1) * crop.half, p.z * 2 * crop.half], i * 3))
  const units = new Map(faceBlendshapes[0]?.categories.map((c) => [c.categoryName, c.score]))
  return { points, expression: Object.fromEntries(FACE_UNITS.filter((u) => units.has(u)).map((u) => [u, units.get(u)!])) as Partial<Record<FaceUnit, number>> }
}

/** The network that tells skin, hair and cloth apart. To be closed after use. */
async function openSegmenter(): Promise<ImageSegmenter> {
  const model = await loadModel('classes')
  return mediapipeTask((api, files) =>
    api.ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetBuffer: model.slice(), delegate: 'CPU' }, runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true }),
  )
}

async function normalsOf(image: Rgba): Promise<NormalMap> {
  const size = image.width
  const { data } = await run('normals', planar(image, 1 / 255, 0, true), [1, 3, size, size])
  const n = size * size
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const x = data[i]
    const y = data[n + i]
    const z = data[2 * n + i]
    const l = Math.hypot(x, y, z) || 1
    out[i * 3] = x / l
    out[i * 3 + 1] = y / l
    out[i * 3 + 2] = z / l
  }
  return { width: size, height: size, data: out }
}

function classesOf(segmenter: ImageSegmenter, canvas: OffscreenCanvas): Plane[] {
  const result = segmenter.segment(canvas)
  const planes = result.confidenceMasks!.map((mask) => ({ width: mask.width, height: mask.height, data: Float32Array.from(mask.getAsFloat32Array()) }))
  result.close()
  return planes
}

// ---------- views ----------

interface Tile {
  crop: Crop
  /** The tile inside its view, in view pixels. */
  x: number
  y: number
  size: number
}

/** Smaller squares inside a crop, given as centre offsets and size in half-widths of the crop. */
const tiles = (crop: Crop, size: number, list: [dx: number, dy: number, scale: number][]): Tile[] =>
  list.map(([dx, dy, scale]) => ({
    crop: { cx: crop.cx + dx * crop.half, cy: crop.cy + dy * crop.half, half: crop.half * scale },
    x: ((1 + dx - scale) / 2) * size,
    y: ((1 + dy - scale) / 2) * size,
    size: scale * size,
  }))

async function readNormals(photo: Source, crop: Crop, size: number, parts: Tile[], done: () => void): Promise<NormalMap> {
  const whole = await normalsOf(cut(photo, crop, 512).image)
  done()
  const n = size * size
  const sum = new Float32Array(n * 3)
  const sample = (map: NormalMap, x: number, y: number, weight: number, at: number) => {
    const fx = Math.min(map.width - 1, Math.max(0, x - 0.5))
    const fy = Math.min(map.height - 1, Math.max(0, y - 0.5))
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const x1 = Math.min(map.width - 1, x0 + 1)
    const y1 = Math.min(map.height - 1, y0 + 1)
    const tx = fx - x0
    const ty = fy - y0
    for (let c = 0; c < 3; c++) {
      const top = map.data[(y0 * map.width + x0) * 3 + c] * (1 - tx) + map.data[(y0 * map.width + x1) * 3 + c] * tx
      const low = map.data[(y1 * map.width + x0) * 3 + c] * (1 - tx) + map.data[(y1 * map.width + x1) * 3 + c] * tx
      sum[at + c] = sum[at + c] * (1 - weight) + (top * (1 - ty) + low * ty) * weight
    }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) sample(whole, ((x + 0.5) / size) * whole.width, ((y + 0.5) / size) * whole.height, 1, (y * size + x) * 3)
  for (const tile of parts) {
    const map = await normalsOf(cut(photo, tile.crop, 512).image)
    done()
    for (let y = Math.max(0, Math.floor(tile.y)); y < Math.min(size, tile.y + tile.size); y++)
      for (let x = Math.max(0, Math.floor(tile.x)); x < Math.min(size, tile.x + tile.size); x++) {
        const u = ((x + 0.5 - tile.x) / tile.size) * map.width
        const v = ((y + 0.5 - tile.y) / tile.size) * map.height
        const weight = feather(u, v, map.width)
        if (weight > 0) sample(map, u, v, weight, (y * size + x) * 3)
      }
  }
  for (let i = 0; i < n; i++) {
    const l = Math.hypot(sum[i * 3], sum[i * 3 + 1], sum[i * 3 + 2]) || 1
    for (let c = 0; c < 3; c++) sum[i * 3 + c] /= l
  }
  return { width: size, height: size, data: sum }
}

function readClasses(segmenter: ImageSegmenter, photo: Source, crop: Crop, image: Rgba, parts: Tile[]): ClassMap {
  const size = image.width
  const sum = classesOf(segmenter, cut(photo, crop, 512).canvas).map((p) => resizePlane(p, size, size))
  for (const tile of parts) {
    const fine = classesOf(segmenter, cut(photo, tile.crop, 512).canvas)
    const at = { x: Math.round(tile.x), y: Math.round(tile.y), size: Math.round(tile.size) }
    const big = fine.map((p) => resizePlane(p, at.size, at.size))
    for (let y = Math.max(0, -at.y); y < Math.min(at.size, size - at.y); y++)
      for (let x = Math.max(0, -at.x); x < Math.min(at.size, size - at.x); x++) {
        const weight = feather(x, y, at.size) * 0.7
        if (weight <= 0) continue
        const to = (y + at.y) * size + x + at.x
        const from = y * at.size + x
        for (let c = 0; c < sum.length; c++) sum[c].data[to] += (big[c].data[from] - sum[c].data[to]) * weight
      }
  }
  // the network works at 256 pixels: let the photo decide where its borders really are
  guidedFilter(image, sum, Math.round(size / 170), 1e-3)
  const n = size * size
  for (let i = 0; i < n; i++) {
    let total = 0
    for (const p of sum) total += p.data[i] = Math.max(0, p.data[i])
    for (const p of sum) p.data[i] /= total || 1
  }
  const [background, hair, bodySkin, faceSkin, clothes, other] = sum
  return { background, hair, bodySkin, faceSkin, clothes, other }
}

// ---------- the whole reading ----------

const boxOf = (points: NormalizedLandmark[], w: number, h: number): PersonBox => {
  const seen = points.filter((p) => (p.visibility ?? 1) > 0.3)
  const list = seen.length > 5 ? seen : points
  const xs = list.map((p) => p.x * w)
  const ys = list.map((p) => p.y * h)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** The first person's points in the photo. `place` turns shares of what the network saw into photo pixels. */
const posePoints = ({ landmarks, worldLandmarks }: PoseLandmarkerResult, place: (u: number, v: number) => [number, number]): PosePoint[] =>
  landmarks[0].map((p, i) => {
    const [x, y] = place(p.x, p.y)
    const w = worldLandmarks[0][i]
    return { x, y, world: [w.x, w.y, w.z], visibility: p.visibility ?? 1 }
  })

/** Photo pixels of a place in a square of the photo, given as shares of its width and height. */
const placeIn = (crop: Crop, u: number, v: number): [number, number] => [crop.cx + (u * 2 - 1) * crop.half, crop.cy + (v * 2 - 1) * crop.half]

/** Numbers of the points of a mirrored person. */
const MIRRORED = [0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9, ...Array.from({ length: 22 }, (_, i) => (i % 2 ? i + 10 : i + 12))]

/** The person's points as the network sees them in one square of the photo, perhaps in a mirror. */
async function poseIn(photo: Source, crop: Crop, mirror = false): Promise<PosePoint[] | null> {
  const { canvas } = cut(photo, crop, 1024)
  if (!mirror) {
    const found = await findPeople(canvas, 1)
    return found.landmarks.length ? posePoints(found, (u, v) => placeIn(crop, u, v)) : null
  }
  const glass = new OffscreenCanvas(1024, 1024)
  const g = glass.getContext('2d')!
  g.setTransform(-1, 0, 0, 1, 1024, 0)
  g.drawImage(canvas, 0, 0)
  const found = await findPeople(glass, 1)
  if (!found.landmarks.length) return null
  const seen = posePoints(found, (u, v) => placeIn(crop, 1 - u, v))
  return MIRRORED.map((i) => ({ ...seen[i], world: [-seen[i].world[0], seen[i].world[1], seen[i].world[2]] }))
}

/**
 * Sets arms right that the network has mixed up, which happens when they cross. The hands in front of the trunk, found
 * without the pose, are the witnesses: when they are not where the arms end, the network looks again in other ways, and
 * the reading that agrees best with the hands is taken.
 */
async function armsOf(photo: Source, pose: PosePoint[], rough: Crop, check: () => void): Promise<{ pose: PosePoint[]; hands: Hands }> {
  const ppm = pixelsPerMetre(pose)
  const chest: Crop = { cx: (pose[11].x + pose[12].x) / 2, cy: (pose[11].y + pose[12].y) / 2 + 0.2 * ppm, half: 0.55 * ppm }
  const task = await openHands(4)
  const found = eachOnce([chest, { ...chest, half: 0.36 * ppm }].flatMap((crop) => handsIn(task, photo, crop, 1024)), ppm)
  task.close()
  check()
  let best = { pose, ...giveHands(pose, found, ppm) }
  const upper: Crop = { cx: chest.cx, cy: chest.cy, half: 0.8 * ppm }
  const looks: [Crop, boolean][] = [[upper, false], [rough, true], [upper, true], [{ ...rough, half: rough.half * 1.25 }, false]]
  for (const [crop, mirror] of looks) {
    if (best.cost < DOUBT) break
    const again = await poseIn(photo, crop, mirror)
    check()
    if (!again) continue
    const arms = withArmsOf(pose, again)
    const judged = giveHands(arms, found, ppm)
    if (judged.cost < best.cost) best = { pose: arms, ...judged }
  }
  if (best.cost > DOUBT) {
    const arms = reachFor(best.pose, found, ppm)
    best = { pose: arms, ...giveHands(arms, found, ppm) }
  }
  return { pose: best.pose, hands: ownHands(best.pose, best.hands, ppm) }
}

/** A square around the head, from ears and nose. */
function headOf(pose: PosePoint[]): Crop {
  const points = [pose[7], pose[8], pose[0]]
  return { cx: points.reduce((sum, p) => sum + p.x, 0) / 3, cy: points.reduce((sum, p) => sum + p.y, 0) / 3, half: 0.24 * pixelsPerMetre(pose) }
}

function shrink(photo: Source, side: number): OffscreenCanvas {
  const k = Math.min(1, side / Math.max(photo.width, photo.height))
  const canvas = new OffscreenCanvas(Math.round(photo.width * k), Math.round(photo.height * k))
  const g = canvas.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(photo, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** People in the photo, largest first. */
export async function listPeople(photo: Source): Promise<PersonBox[]> {
  const { width, height } = photo
  const { landmarks } = await findPeople(shrink(photo, 1280), 5)
  if (landmarks.length) return landmarks.map((l) => boxOf(l, width, height)).sort((a, b) => b.height * b.width - a.height * a.width)
  // the network looks for whole people and misses a face that fills the photo, unless it is seen from further away
  for (const zoom of [0.9, 1.5]) {
    const far: Crop = { cx: width / 2, cy: height / 2, half: zoom * Math.max(width, height) }
    const { landmarks: [found] } = await findPeople(cut(photo, far, 1024).canvas, 1)
    if (!found) continue
    const { x, y, width: w, height: h } = boxOf(found, 1, 1)
    const [left, top] = placeIn(far, x, y)
    return [{ x: left, y: top, width: w * 2 * far.half, height: h * 2 * far.half }]
  }
  return []
}

export class PhotoError extends Error {
  constructor(readonly reason: 'nobody' | 'cropped' | 'small', message: string) {
    super(message)
  }
}

export interface ReadOptions {
  /** The person to read when there are several; the largest by default. */
  person?: PersonBox
  focal?: number | null
  onStep?: OnStep
  check?: () => void
}

export async function readPhoto(photo: Source, { person, focal = null, onStep = () => {}, check = () => {} }: ReadOptions = {}): Promise<Reading> {
  const { width, height } = photo

  // 1. the person and the pose, first in the whole photo and then again close up
  onStep('person', 0)
  const box = person ?? (await listPeople(photo))[0]
  if (!box) throw new PhotoError('nobody', 'We could not find a person in this photo.')
  if (box.height < 160) throw new PhotoError('small', 'The person in this photo is too small to work from.')
  check()
  let rough: Crop = { cx: box.x + box.width / 2, cy: box.y + box.height * 0.45, half: Math.max(box.height * 0.68, box.width * 0.62) }
  onStep('person', 0.5)
  let seen = await poseIn(photo, rough)
  // as in `listPeople`: what is too close for the network is looked at from further away
  for (const zoom of [0.9, 1.5]) if (!seen) seen = await poseIn(photo, (rough = { cx: width / 2, cy: height / 2, half: zoom * Math.max(width, height) }))
  if (!seen) throw new PhotoError('nobody', 'We could not read the pose in this photo.')
  check()
  const { pose, hands: rest } = await armsOf(photo, seen, rough, check)
  const ppm = pixelsPerMetre(pose)
  check()

  // 2. the outline
  onStep('outline', 0)
  const first = await matteOf(cut(photo, rough, 512).image)
  let [x0, y0, x1, y1] = [512, 512, 0, 0]
  const columns = new Float32Array(512)
  const rows = new Float32Array(512)
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const a = first.data[y * 512 + x] > 0.5 ? 1 : 0
      columns[x] += a
      rows[y] += a
    }
  for (let i = 0; i < 512; i++) {
    if (columns[i] > 2) [x0, x1] = [Math.min(x0, i), Math.max(x1, i)]
    if (rows[i] > 2) [y0, y1] = [Math.min(y0, i), Math.max(y1, i)]
  }
  if (x1 <= x0 || y1 <= y0) throw new PhotoError('nobody', 'We could not separate the person from the background.')
  const [left, top, right, bottom] = withLimbs([...placeIn(rough, x0 / 512, y0 / 512), ...placeIn(rough, (x1 + 1) / 512, (y1 + 1) / 512)], pose, photo, ppm)
  const bodyCrop: Crop = { cx: (left + right) / 2, cy: (top + bottom) / 2, half: Math.max(bottom - top, right - left) * 0.54 }
  const bodyImage = cut(photo, bodyCrop, BODY_SIZE).image
  const bodyMatte = await outlineIn(photo, bodyCrop, BODY_SIZE, 768)
  const headCrop = withRoom(headOf(pose), bodyMatte, bodyCrop)
  const headImage = cut(photo, headCrop, HEAD_SIZE).image
  onStep('outline', 0.6)
  const headMatte = await outlineIn(photo, headCrop, HEAD_SIZE, 512)
  check()

  // 3. face and hands
  onStep('face', 0)
  const face = await faceIn(photo, headCrop)
  check()

  onStep('hands', 0)
  const handTask = await openHands(1)
  /** A closer look at a hand: where it was found already, or around the end of the arm. */
  const hand = (known: FoundHand | null, wrist: PosePoint, elbow: PosePoint, tips: PosePoint[]) => {
    if (!known && wrist.visibility < 0.4) return null
    const mean = (c: number) => known!.points.reduce((sum, v, i) => (i % 3 === c ? sum + v / 21 : sum), 0)
    const [cx, cy] = known ? [mean(0), mean(1)] : [(wrist.x + tips[0].x + tips[1].x) / 3 + (wrist.x - elbow.x) * 0.1, (wrist.y + tips[0].y + tips[1].y) / 3 + (wrist.y - elbow.y) * 0.1]
    const seen = handsIn(handTask, photo, { cx, cy, half: 0.15 * ppm }, 512)[0]
    const at = known ? { x: known.points[0], y: known.points[1] } : wrist
    return seen && Math.hypot(seen.points[0] - at.x, seen.points[1] - at.y) < 0.09 * ppm ? seen.points : (known?.points ?? null)
  }
  // MediaPipe's odd points are on the person's left
  const hands = { l: hand(rest.l, pose[15], pose[13], [pose[17], pose[19]]), r: hand(rest.r, pose[16], pose[14], [pose[18], pose[20]]) }
  handTask.close()
  check()

  // 4. what is skin, hair and cloth
  onStep('classes', 0)
  const segmenter = await openSegmenter()
  const bodyClasses = readClasses(segmenter, photo, bodyCrop, bodyImage, tiles(bodyCrop, BODY_SIZE, [[0, -0.5, 0.5], [0, 0, 0.5], [0, 0.5, 0.5], [0, -0.68, 0.32]]))
  onStep('classes', 0.7)
  const headClasses = readClasses(segmenter, photo, headCrop, headImage, tiles(headCrop, HEAD_SIZE, [[0, -0.1, 0.7]]))
  segmenter.close()
  check()
  const [bodyParts, headParts] = [
    { crop: bodyCrop, size: BODY_SIZE, image: bodyImage, matte: bodyMatte, classes: bodyClasses },
    { crop: headCrop, size: HEAD_SIZE, image: headImage, matte: headMatte, classes: headClasses },
  ]
  const mended = mendCutout(bodyParts, headParts, pose, photo, ppm)
  const whole = { ...bodyParts, ...mended?.body }
  const classes = leatherIn(whole, pose, ppm) ?? whole.classes
  check()

  // 5. the shape of every fold: the large network, on the whole body, two halves and the head
  let runs = 0
  const step = () => {
    onStep('surface', ++runs / 4)
    check()
  }
  onStep('surface', 0)
  const bodyNormals = await readNormals(photo, bodyCrop, BODY_SIZE, tiles(bodyCrop, BODY_SIZE, [[0, -0.42, 0.58], [0, 0.42, 0.58]]), step)
  const headNormals = await readNormals(photo, headCrop, HEAD_SIZE, [], step)

  return {
    width,
    height,
    pose: belowFace(pose, face, photo),
    face,
    hands,
    focal,
    detail: closeUp(photo, left, top, right, bottom),
    body: { ...whole, classes, normals: bodyNormals },
    head: { ...headParts, ...mended?.head, normals: headNormals },
  }
}

/** Reads a closer photo of a face. */
export async function readPortrait(photo: Source, { focal = null, onStep = () => {}, check = () => {} }: ReadOptions = {}): Promise<Portrait> {
  const { width, height } = photo
  // first in the whole photo, then again in a square around the head
  onStep('person', 0)
  let rough = await faceIn(photo, { cx: width / 2, cy: height / 2, half: Math.max(width, height) / 2 })
  if (!rough) {
    // a face that fills only a small part of the photo is found by way of the body
    const found = await findPeople(shrink(photo, 1280), 1)
    if (found.landmarks.length) rough = await faceIn(photo, headOf(posePoints(found, (u, v) => [u * width, v * height])))
  }
  if (!rough) throw new PhotoError('nobody', 'We could not find a face in this photo.')
  check()
  const at = (id: number) => [0, 1, 2].map((c) => rough.points[id * 3 + c])
  const [forehead, chin, right, left, nose] = [10, 152, 234, 454, 1].map(at)
  const tall = Math.hypot(forehead[0] - chin[0], forehead[1] - chin[1], forehead[2] - chin[2])
  const crop: Crop = { cx: (right[0] + left[0] + nose[0]) / 3, cy: (right[1] + left[1] + nose[1]) / 3, half: (tall * HEADROOM) / 2 }
  onStep('face', 0)
  const face = (await faceIn(photo, crop)) ?? rough
  check()
  onStep('outline', 0)
  const { image } = cut(photo, crop, HEAD_SIZE)
  const matte = await outlineIn(photo, crop, HEAD_SIZE, 768)
  check()
  onStep('classes', 0)
  const segmenter = await openSegmenter()
  const classes = readClasses(segmenter, photo, crop, image, tiles(crop, HEAD_SIZE, [[0, -0.1, 0.7]]))
  segmenter.close()
  check()
  let runs = 0
  onStep('surface', 0)
  const normals = await readNormals(photo, crop, HEAD_SIZE, tiles(crop, HEAD_SIZE, [[0, 0.02, 0.56]]), () => {
    onStep('surface', ++runs / 2)
    check()
  })
  const detail = closeUp(photo, Math.max(0, crop.cx - crop.half), Math.max(0, crop.cy - crop.half), Math.min(width, crop.cx + crop.half), Math.min(height, crop.cy + crop.half), PORTRAIT_SIZE)
  return { width, height, face, focal, detail, head: { crop, size: HEAD_SIZE, image, matte, classes, normals } }
}
