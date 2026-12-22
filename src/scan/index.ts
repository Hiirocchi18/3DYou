/**
 * From a photo to a measured person: the one entry to photo/, fit/ and bake/ for the interface.
 * Everything runs in workers on this device.
 */
import { newAvatar, wear, type AvatarSpec } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import type { PersonBox } from '@/photo/types'

export interface ScanAnswers {
  /** Standing height in metres without shoes, or null when the person did not say. */
  height: number | null
  /** Build to start from: 0 for narrower shoulders and wider hips, 1 for the opposite, null tries both. */
  frame: number | null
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
  /** A closer photo of the same face, for sharper skin and eyes. */
  face?: Blob | null
  /** Asks which person is meant when there are several. Without it the largest one is used. */
  choose?: (photo: ImageBitmap, people: PersonBox[]) => Promise<number>
  onProgress?: (progress: ScanProgress) => void
  signal?: AbortSignal
}

/** Measures the person in a photo. Rejects with a ScanError, or an AbortError when cancelled. */
export async function scanPhoto(file: Blob, answers: ScanAnswers, options: ScanOptions = {}): Promise<Scan> {
  void answers
  options.signal?.throwIfAborted()
  await createImageBitmap(file).catch(() => {
    throw new ScanError('unreadable', 'This file could not be opened as a photo. Use a JPEG, PNG or WebP picture.')
  })
  throw new ScanError('broken', 'Measuring photos is not connected yet.')
}

/** The avatar as the photo shows it: same body, clothes, hair, pose, face and light. */
export function specFromScan(scan: Scan): AvatarSpec {
  const start = newAvatar()
  return {
    ...start,
    scan: scan.id,
    body: structuredClone(scan.shape),
    skin: { ...start.skin, source: 'photo', shine: 0.3 },
    hair: { ...start.hair, style: scan.hair ? 'photo' : 'none', color: null, highlights: 0, frizz: 0, beard: scan.beard ? 'photo' : 'none' },
    outfit: [...scan.garments].sort((a, b) => a.layer - b.layer).map((g) => wear(g.id)),
    motion: { ...start.motion, clip: 'photo' },
    face: { ...start.face, gaze: 'photo' },
    scene: { ...start.scene, light: 'photo' },
  }
}
