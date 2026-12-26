/**
 * From a photo to a measured person: the one entry to photo/, fit/ and bake/ for the interface.
 * Everything runs in workers on this device.
 */
import { newAvatar, type AvatarSpec } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import type { Rgba } from '@/core/image'
import { connect, transfer, type CallOptions } from '@/core/rpc'
import { focalOf } from '@/photo/exif'
import { MODELS } from '@/photo/models'
import type { PersonBox, View } from '@/photo/types'
import type { VisionHandlers } from '@/photo/vision.worker'
import { marksOf } from './marks'
import { firstOutfit } from './outfit'
import type { ScanHandlers } from './scan.worker'

export interface ScanAnswers {
  /** Standing height in metres without shoes, or null when the person did not say. */
  height: number | null
  /** Build to start from: 0 for narrower shoulders and wider hips, 1 for the opposite, null tries both. */
  frame: number | null
  /** How light the skin is, one of `SKIN_TONES`. Without it the photo is asked, which can only guess it. */
  skin?: number | null
}

/** In this order. The first visit also downloads the networks. */
export const SCAN_STEPS = ['open', 'download', 'look', 'measure', 'shape', 'clothes', 'hair', 'paint'] as const
export type ScanStep = (typeof SCAN_STEPS)[number]

/** What is known so far, for drawing over the photo. All places are shares (0 to 1) of the photo's width and height. */
export interface ScanMarks {
  /** The upright photo, at most 1600 pixels on its longer side. */
  photo: ImageBitmap | null
  /** Closed outline around the person, x and y in turn. */
  outline: Float32Array | null
  /** 468 points of the face, x and y in turn. */
  face: Float32Array | null
  /** 21 points per hand that was found. */
  hands: Float32Array[]
  /** Measuring tapes, as polylines on the body. The length is known once the body is fitted. */
  tapes: { id: 'height' | 'shoulders' | 'arm' | 'leg'; points: Float32Array; metres: number | null }[]
}

export interface ScanProgress {
  step: ScanStep
  /** 0 to 1 over the whole scan. */
  done: number
  /** While downloading. */
  bytes: { loaded: number; total: number } | null
  /** Grows from call to call; the object is new each time something was added. */
  marks: ScanMarks
}

export type ScanFailure = 'unreadable' | 'nobody' | 'too-small' | 'download' | 'memory' | 'broken'

/** The message is written for the person and says what to do. */
export class ScanError extends Error {
  constructor(
    readonly code: ScanFailure,
    message: string,
  ) {
    super(message)
    this.name = 'ScanError'
  }
}

export interface ScanOptions {
  /** A closer photo of the same face, for its shape, sharper skin and eyes. Notes tell when it could not be used. */
  face?: Blob | null
  /** Asks which person is meant when there are several. Without it the largest one is used. */
  choose?: (photo: ImageBitmap, people: PersonBox[]) => Promise<number>
  onProgress?: (progress: ScanProgress) => void
  signal?: AbortSignal
}

/** Longest side of the photo that is kept with the scan. */
const KEPT = 1600
/** Share of the whole scan that has passed when a step begins. */
const BEGINS: Record<ScanStep, number> = { open: 0, download: 0.01, look: 0.1, measure: 0.12, shape: 0.42, clothes: 0.62, hair: 0.86, paint: 0.92 }

const MESSAGES: Record<ScanFailure, string> = {
  unreadable: 'This file could not be opened as a photo. Use a JPEG, PNG or WebP picture.',
  nobody: 'No person was found in this photo. Use one that shows the whole body, with some space around it.',
  'too-small': 'The person in this photo is too small to measure. Use a photo that shows them larger.',
  download: 'The measuring tools could not be downloaded. Check your connection and try again.',
  memory: 'This device ran out of memory while measuring. Close other tabs and try again, or use a smaller photo.',
  broken: 'Something went wrong while measuring this photo. Try again, or use another photo.',
}

/** Finds out what stopped a scan. Errors from workers arrive as plain text. */
function failureOf(error: unknown): unknown {
  if (error instanceof ScanError || (error instanceof DOMException && error.name === 'AbortError')) return error
  const text = error instanceof Error ? error.message : String(error)
  const code: ScanFailure = text.startsWith('nobody:')
    ? 'nobody'
    : text.startsWith('small:')
      ? 'too-small'
      : /could not load|failed to fetch|networkerror|load failed/i.test(text)
        ? 'download'
        : /memory|allocation|array buffer|invalid array length/i.test(text)
          ? 'memory'
          : 'broken'
  const known = new ScanError(code, MESSAGES[code])
  known.cause = error
  return known
}

/** A worker that ends with the scan, whether it succeeds or not. A crash rejects every open call. */
function employ<T extends Parameters<typeof connect>[0] & Worker>(worker: T) {
  let crash: (reason: Error) => void = () => {}
  const crashed = new Promise<never>((_, reject) => (crash = reject))
  crashed.catch(() => {})
  worker.addEventListener('error', (event) => crash(new Error(event.message || 'The worker ran out of memory.')))
  worker.addEventListener('messageerror', () => crash(new Error('The worker ran out of memory.')))
  return { worker, orCrash: <R>(work: Promise<R>) => Promise.race([work, crashed]) }
}

const pixels = (bitmap: ImageBitmap): Rgba => {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  // transparent pictures stand in front of white
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(bitmap, 0, 0)
  return g.getImageData(0, 0, canvas.width, canvas.height)
}

/** Upright, with the focal length in pixels when the first bytes of the file describe the lens. */
async function openPhoto(file: Blob) {
  const photo = await createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none' })
  return { photo, focal: focalOf(await file.slice(0, 1 << 18).arrayBuffer(), photo.width, photo.height) }
}

const planesOf = ({ image, matte, normals, classes }: View) => [image, matte, normals, ...Object.values(classes)]

/** Measures the person in a photo. Rejects with a ScanError, or an AbortError when cancelled. */
export async function scanPhoto(file: Blob, answers: ScanAnswers, options: ScanOptions = {}): Promise<Scan> {
  const workers: Worker[] = []
  const stop = () => workers.forEach((w) => w.terminate())
  try {
    return await scan(file, answers, options, workers)
  } catch (error) {
    throw failureOf(error)
  } finally {
    stop()
  }
}

async function scan(file: Blob, answers: ScanAnswers, { face, choose, onProgress, signal }: ScanOptions, workers: Worker[]): Promise<Scan> {
  let marks: ScanMarks = { photo: null, outline: null, face: null, hands: [], tapes: [] }
  let step: ScanStep = 'open'
  const tell = (now: ScanStep, share = 0, bytes: ScanProgress['bytes'] = null) => {
    signal?.throwIfAborted()
    step = now
    const next = SCAN_STEPS[SCAN_STEPS.indexOf(now) + 1]
    onProgress?.({ step: now, done: BEGINS[now] + ((next ? BEGINS[next] : 1) - BEGINS[now]) * Math.min(1, share), bytes, marks })
  }
  const during = (now: ScanStep, from = 0, to = 1): CallOptions => ({ signal, onProgress: (share) => step === now && !signal?.aborted && tell(now, from + (to - from) * share) })
  /** Rejects as soon as the person cancels, even while a worker is deep in a calculation. */
  const cancelled = new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true }))
  cancelled.catch(() => {})

  tell('open')
  const { photo, focal } = await openPhoto(file).catch(() => {
    throw new ScanError('unreadable', MESSAGES.unreadable)
  })
  const { width, height } = photo
  const k = Math.min(1, KEPT / Math.max(width, height))
  const small = await createImageBitmap(photo, { resizeWidth: Math.max(1, Math.round(width * k)), resizeHeight: Math.max(1, Math.round(height * k)), resizeQuality: 'high' })
  marks = { ...marks, photo: small }

  tell('download')
  const eyes = employ(new Worker(new URL('../photo/vision.worker.ts', import.meta.url), { type: 'module' }))
  workers.push(eyes.worker)
  const look = connect<VisionHandlers>(eyes.worker)
  const total = Object.values(MODELS).reduce((sum, m) => sum + m.bytes, 0)
  const by = <R>(who: ReturnType<typeof employ>, work: Promise<R>) => Promise.race([who.orCrash(work), cancelled])
  await by(eyes, look('load', null, { signal, onProgress: (share) => tell('download', share, { loaded: Math.round(share * total), total }) }))

  tell('look')
  const people = await by(eyes, look('people', { photo }, during('look')))
  if (!people.length) throw new ScanError('nobody', MESSAGES.nobody)
  const person = people[people.length > 1 && choose ? await Promise.race([choose(photo, people), cancelled]) : 0]

  tell('measure')
  const reading = await by(eyes, look('read', transfer({ photo, person, focal }, [photo]), during('measure', 0, face ? 0.7 : 1)))
  if (face)
    // the second photo only helps, so the scan goes on without one that cannot be used
    reading.portrait = await openPhoto(face)
      .then((near) => by(eyes, look('portrait', transfer(near, [near.photo]), during('measure', 0.7))))
      .catch((error: unknown) => {
        if (signal?.aborted) throw error
        return null
      })
  eyes.worker.terminate()
  marks = { ...marks, ...marksOf(reading) }

  tell('shape')
  const hands = employ(new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' }))
  workers.push(hands.worker)
  const build = connect<ScanHandlers>(hands.worker)
  const { detail, body, head, portrait } = reading
  const planes = [detail.image, ...planesOf(body), ...planesOf(head), ...(portrait ? [portrait.detail.image, ...planesOf(portrait.head)] : [])]
  await by(hands, build('start', transfer({ reading, answers }, planes.map((p) => p.data.buffer as ArrayBuffer))))
  const tapes = await by(hands, build('shape', { tapes: marks.tapes }, during('shape')))
  marks = { ...marks, tapes }
  tell('clothes')
  await by(hands, build('clothes', null, during('clothes')))
  tell('hair')
  await by(hands, build('hair', null, during('hair')))
  tell('paint')
  const result = await by(hands, build('paint', { photo: pixels(small), id: `scan-${crypto.randomUUID()}` }, during('paint')))
  tell('paint', 1)
  return result
}

/** The avatar as the photo shows it: same body, clothes, hair, pose, face and light. Legs outside the photo get plain clothes. */
export function specFromScan(scan: Scan): AvatarSpec {
  const start = newAvatar()
  return {
    ...start,
    scan: scan.id,
    body: structuredClone(scan.shape),
    skin: { ...start.skin, source: 'photo', shine: 0.2 },
    hair: { ...start.hair, style: scan.hair ? 'photo' : 'none', color: null, highlights: 0, frizz: 0, beard: scan.beard ? 'photo' : 'none' },
    outfit: firstOutfit(scan),
    motion: { ...start.motion, clip: 'photo' },
    face: { ...start.face, gaze: 'photo' },
    scene: { ...start.scene, light: 'photo' },
  }
}
