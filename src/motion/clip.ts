/**
 * Clips in the canonical skeleton: hip positions in leg lengths and 52 local rotations per frame.
 *
 * A clip file is a pack (core/pack.ts) with one array. Rotations are stored as 12 bit integers, hip
 * positions as 13 bit integers, both as changes of the change from frame to frame, which gzip shrinks to about one
 * byte per value. Bones that do not move are listed once in the header.
 */
import { BONE_COUNT, type Pose } from '@/body/skeleton'
import { packInts, unpackInts } from '@/core/codec'
import type { Pack } from '@/core/pack'
import { qAngle, type Quat } from '@/core/vec'

const TURN = 4095
const PLACE = 8192

export interface ClipData {
  id: string
  frames: number
  duration: number
  /** The last frame equals the first. */
  loop: boolean
  /** Direction the hips face on average, in radians from +Z towards +X. Widens the stance the right way. */
  heading: number
  /** Bones with their own curve, in order. */
  moving: number[]
  /** Everything else as [bone, x, y, z, w]. */
  still: [number, number, number, number, number][]
}

export interface Clip extends Omit<ClipData, 'moving' | 'still'> {
  hip: Float32Array
  /** frames x 52 x 4. */
  q: Float32Array
}

/** Turns frames into the contents of a clip file. Consecutive rotations must not flip sign. */
export function encodeClip(info: Omit<ClipData, 'moving' | 'still' | 'frames'>, frames: Pose[], tolerance = 0.0035): { data: ClipData; arrays: { curves: Uint8Array<ArrayBuffer> } } {
  const n = frames.length
  const moving: number[] = []
  const still: ClipData['still'] = []
  for (let b = 0; b < BONE_COUNT; b++) {
    const middle = frames[n >> 1].q[b]
    if (frames.every((f) => qAngle(f.q[b], middle) < tolerance)) still.push([b, ...(middle.map((x) => Math.round(x * TURN)) as Quat)])
    else moving.push(b)
  }
  const stride = 3 + moving.length * 4
  const values = new Int32Array(n * stride)
  const channel = (c: number, scale: number, at: (f: number) => number) => {
    let last = 0
    for (let f = 0; f < n; f++) {
      const v = Math.round(at(f) * scale)
      values[f * stride + c] = v - last
      last = v
    }
  }
  for (let c = 0; c < 3; c++) channel(c, PLACE, (f) => frames[f].hip[c])
  moving.forEach((b, k) => {
    for (let c = 0; c < 4; c++) channel(3 + k * 4 + c, TURN, (f) => frames[f].q[b][c])
  })
  return { data: { ...info, frames: n, moving, still }, arrays: { curves: packInts(values, stride) } }
}

export function decodeClip({ data, arrays }: Pack<ClipData>): Clip {
  const { moving, still, ...info } = data
  const n = data.frames
  const stride = 3 + moving.length * 4
  const steps = unpackInts(arrays.curves as Uint8Array, stride)
  const hip = new Float32Array(n * 3)
  const q = new Float32Array(n * BONE_COUNT * 4)
  for (let c = 0; c < stride; c++) {
    let v = 0
    for (let f = 0; f < n; f++) {
      v += steps[f * stride + c]
      if (c < 3) hip[f * 3 + c] = v / PLACE
      else q[(f * BONE_COUNT + moving[(c - 3) >> 2]) * 4 + ((c - 3) & 3)] = v / TURN
    }
  }
  for (const [b, ...v] of still) for (let f = 0; f < n; f++) for (let c = 0; c < 4; c++) q[(f * BONE_COUNT + b) * 4 + c] = v[c] / TURN
  for (let i = 0; i < q.length; i += 4) {
    const l = 1 / Math.hypot(q[i], q[i + 1], q[i + 2], q[i + 3])
    for (let c = 0; c < 4; c++) q[i + c] *= l
  }
  return { ...info, hip, q }
}

/** Seconds inside the clip: loops wrap around, other clips stop at their ends. */
export const clipTime = (clip: { duration: number; loop: boolean }, t: number): number =>
  clip.loop ? ((t % clip.duration) + clip.duration) % clip.duration : Math.min(clip.duration, Math.max(0, t))

/** The pose at a time, on a smooth curve through the frames so that 24 frames per second do not show. */
export function sampleClip(clip: Clip, t: number, out: Pose): Pose {
  const { frames: n, hip, q } = clip
  const x = n > 1 ? (clipTime(clip, t) / clip.duration) * (n - 1) : 0
  const i1 = Math.min(n - 1, Math.floor(x))
  const u = x - i1
  // the last frame of a loop repeats the first, so its neighbours are the second and the second to last
  const i2 = i1 + 1 < n ? i1 + 1 : clip.loop && n > 1 ? 1 : i1
  const i0 = i1 > 0 ? i1 - 1 : clip.loop && n > 1 ? n - 2 : 0
  const i3 = i2 + 1 < n ? i2 + 1 : clip.loop && n > 1 ? 1 : i2
  const u2 = u * u
  const u3 = u2 * u
  const a = -0.5 * u3 + u2 - 0.5 * u
  const b = 1.5 * u3 - 2.5 * u2 + 1
  const c = -1.5 * u3 + 2 * u2 + 0.5 * u
  const d = 0.5 * u3 - 0.5 * u2
  for (let k = 0; k < 3; k++) out.hip[k] = a * hip[i0 * 3 + k] + b * hip[i1 * 3 + k] + c * hip[i2 * 3 + k] + d * hip[i3 * 3 + k]
  for (let j = 0; j < BONE_COUNT; j++) {
    const p1 = (i1 * BONE_COUNT + j) * 4
    const x1 = q[p1]
    const y1 = q[p1 + 1]
    const z1 = q[p1 + 2]
    const w1 = q[p1 + 3]
    // only a loop whose two ends were stored with opposite signs needs the flip
    const near = (at: number) => (q[at] * x1 + q[at + 1] * y1 + q[at + 2] * z1 + q[at + 3] * w1 < 0 ? -1 : 1)
    const p0 = (i0 * BONE_COUNT + j) * 4
    const p2 = (i2 * BONE_COUNT + j) * 4
    const p3 = (i3 * BONE_COUNT + j) * 4
    const wa = a * near(p0)
    const wc = c * near(p2)
    const wd = d * near(p3)
    const o = out.q[j]
    o[0] = wa * q[p0] + b * x1 + wc * q[p2] + wd * q[p3]
    o[1] = wa * q[p0 + 1] + b * y1 + wc * q[p2 + 1] + wd * q[p3 + 1]
    o[2] = wa * q[p0 + 2] + b * z1 + wc * q[p2 + 2] + wd * q[p3 + 2]
    o[3] = wa * q[p0 + 3] + b * w1 + wc * q[p2 + 3] + wd * q[p3 + 3]
    const l = 1 / (Math.sqrt(o[0] * o[0] + o[1] * o[1] + o[2] * o[2] + o[3] * o[3]) || 1)
    o[0] *= l
    o[1] *= l
    o[2] *= l
    o[3] *= l
  }
  return out
}
