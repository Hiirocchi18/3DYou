/**
 * Gives hair the order between single strands and the whole head: strands gather in locks, locks curl as one, and
 * hidden long hair takes over the waves that the photo shows.
 */
import { samplePlane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import type { Scene } from './fromPhoto'
import { hash } from './scalp'
import { POINTS, shorten, smoothStrands, strandLength } from './strands'

export interface LockShape {
  /** Distance between locks in metres. */
  size: number
  /** How closely strands follow the middle of their lock at its end, 0 to 1. */
  hold: number
  /** Radius of the curls and length of one turn along the lock, in metres. 0 for straight locks. */
  radius: number
  pitch: number
  /** Neighbouring locks swing together, as in long waves. Otherwise each winds its own way. */
  together?: boolean
  /** Tufts form at the length of a finger's width already, over a scalp that is dark with hair. */
  short?: boolean
}

export interface Locks {
  /** Number of the lock of each guide. */
  of: Int32Array
  /** 0 in the middle of the lock, 1 at its edge. */
  edge: Float32Array
}

/** Pulls the guides together in place. */
export function gatherLocks(positions: Float32Array, field: BodyField, shape: LockShape, full: (strand: number) => number = () => 1): Locks {
  const row = POINTS * 3
  const n = positions.length / row
  const mid = Math.round((POINTS - 1) * 0.6) * 3
  const middles: number[] = []
  const cells = new Map<number, number[]>()
  const key = (x: number, y: number, z: number) => Math.floor(x / shape.size) * 73856093 ^ Math.floor(y / shape.size) * 19349663 ^ Math.floor(z / shape.size) * 83492791
  const nearest = (g: number): [lock: number, distance: number] => {
    const o = g * row
    let [best, least] = [-1, Infinity]
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const l of cells.get(key(positions[o + mid] + dx * shape.size, positions[o + mid + 1] + dy * shape.size, positions[o + mid + 2] + dz * shape.size)) ?? []) {
            const c = middles[l] * row
            let d = 0
            for (let k = 0; k < 3; k++) d += (positions[o + mid + k] - positions[c + mid + k]) ** 2 + 0.2 * (positions[o + k] - positions[c + k]) ** 2 + 0.3 * (positions[o + row - 3 + k] - positions[c + row - 3 + k]) ** 2
            if (d < least) [best, least] = [l, d]
          }
    return [best, Math.sqrt(least)]
  }
  const locks: Locks = { of: new Int32Array(n), edge: new Float32Array(n) }
  for (let g = 0; g < n; g++) {
    const [, d] = nearest(g)
    if (d < shape.size * (0.65 + 0.6 * hash(g * 31 + 7))) continue
    const o = g * row + mid
    const k = key(positions[o], positions[o + 1], positions[o + 2])
    const list = cells.get(k)
    if (list) list.push(middles.length)
    else cells.set(k, [middles.length])
    middles.push(g)
  }
  for (let g = 0; g < n; g++) {
    const [lock, d] = nearest(g)
    locks.of[g] = lock
    locks.edge[g] = clamp(d / shape.size, 0, 1)
  }
  const cores = new Float32Array(middles.length * row)
  middles.forEach((g, l) => cores.set(positions.subarray(g * row, g * row + row), l * row))
  // one strand wanders more than a whole lock does
  smoothStrands(cores, POINTS, 3)
  const u: Vec3 = [0, 0, 0]
  const w: Vec3 = [0, 0, 0]
  for (let g = 0; g < n; g++) {
    const l = locks.of[g]
    if (l < 0) continue
    const [a, c] = [g * row, l * row]
    const length = strandLength(positions, POINTS, g)
    const rich = smoothstep(0.1, 0.9, full(g))
    // hair shorter than a lock is wide would only leave skin open between the locks
    const hold = shape.hold * (shape.short ? smoothstep(0.004, 0.014, length) : smoothstep(0.008, 0.03, length)) * (0.75 + 0.5 * hash(l * 5 + 1)) * (1 - 0.45 * hash(g * 3 + 2)) * (0.25 + 0.75 * rich)
    // a turn needs five points to look round, so long strands can only show wide curls
    const pitch = Math.max(shape.pitch, (length / (POINTS - 1)) * 4.5)
    const wide = Math.min(Math.max(shape.radius, 0.014), shape.radius * (pitch / (shape.pitch || 1)) ** 0.75)
    const r = Math.min(wide * (0.65 + 0.7 * hash(l * 5 + 2)), length * 0.16) * (0.85 + 0.3 * hash(g * 3 + 1)) * rich
    const [x, y, z] = [cores[c + mid], cores[c + mid + 1], cores[c + mid + 2]]
    const swing = shape.together ? 2.6 * Math.sin(x * 31 + z * 17) + 1.8 * Math.sin(y * 9 + x * 13) + hash(l * 5 + 3) * 1.4 : hash(l * 5 + 3) * 6.28
    const phase = swing + (hash(g * 3) - 0.5) * 0.9
    const way = shape.together || hash(l * 5 + 4) < 0.5 ? -1 : 1
    let along = 0
    let started = false
    for (let i = 1; i < POINTS; i++) {
      const t = i / (POINTS - 1)
      const o = a + i * 3
      const k = Math.min(0.95, hold * smoothstep(0.08, 0.8, t))
      for (let j = 0; j < 3; j++) positions[o + j] += (cores[c + i * 3 + j] - positions[o + j]) * k
      if (!r) continue
      // the frame runs along the lock without turning around it
      const e = c + Math.min(POINTS - 2, i) * 3
      const tangent = [cores[e + 3] - cores[e - 3], cores[e + 4] - cores[e - 2], cores[e + 5] - cores[e - 1]]
      const m = Math.hypot(tangent[0], tangent[1], tangent[2]) || 1
      for (let j = 0; j < 3; j++) tangent[j] /= m
      if (!started) {
        const flat = Math.abs(tangent[1]) < 0.8
        u[0] = flat ? tangent[2] : 0
        u[1] = flat ? 0 : -tangent[2]
        u[2] = flat ? -tangent[0] : tangent[1]
        started = true
      }
      const d = u[0] * tangent[0] + u[1] * tangent[1] + u[2] * tangent[2]
      for (let j = 0; j < 3; j++) u[j] -= d * tangent[j]
      const s = Math.hypot(u[0], u[1], u[2]) || 1
      for (let j = 0; j < 3; j++) u[j] /= s
      w[0] = tangent[1] * u[2] - tangent[2] * u[1]
      w[1] = tangent[2] * u[0] - tangent[0] * u[2]
      w[2] = tangent[0] * u[1] - tangent[1] * u[0]
      along += length / (POINTS - 1)
      const turn = phase + way * (along / pitch) * 6.28
      const grow = r * smoothstep(0, 0.4, t)
      for (let j = 0; j < 3; j++) positions[o + j] += (u[j] * Math.cos(turn) + w[j] * Math.sin(turn)) * grow
    }
  }
  for (let o = 0; o < positions.length; o += 3) if ((o / 3) % POINTS) field.push(positions, o, 0.0012)
  return locks
}

/** Share of its length after which a lock closes, and how closely it does. */
const CLOSING = 0.62
const CLOSED = 0.72

/**
 * Long locks run out into soft points: towards their ends strands come together, and those from the edge of a lock end first.
 * `lock` holds a number per strand, `edge` how far from the middle it lies.
 */
export function pointed(positions: Float32Array, lock: ArrayLike<number>, edge: ArrayLike<number>): void {
  const row = POINTS * 3
  const from = Math.floor(CLOSING * (POINTS - 1))
  const middles = new Map<number, { n: number; way: Float32Array }>()
  for (let s = 0; s < lock.length; s++) {
    let middle = middles.get(lock[s])
    if (!middle) middles.set(lock[s], (middle = { n: 0, way: new Float32Array(row) }))
    middle.n++
    for (let i = from * 3; i < row; i++) middle.way[i] += positions[s * row + i]
  }
  for (const { n, way } of middles.values()) for (let i = 0; i < row; i++) way[i] /= n
  for (let s = 0; s < lock.length; s++) {
    const { n, way } = middles.get(lock[s])!
    if (n < 4) continue
    const o = s * row
    // a strand that ends somewhere else does not belong to this point
    const away = Math.hypot(positions[o + row - 3] - way[row - 3], positions[o + row - 2] - way[row - 2], positions[o + row - 1] - way[row - 1])
    const hold = CLOSED * (0.6 + 0.4 * hash(s * 7 + 3)) * (1 - smoothstep(0.015, 0.04, away))
    for (let i = from + 1; i < POINTS; i++) {
      const k = hold * smoothstep(CLOSING, 1, i / (POINTS - 1))
      for (let c = 0; c < 3; c++) positions[o + i * 3 + c] += (way[i * 3 + c] - positions[o + i * 3 + c]) * k
    }
    shorten(positions, POINTS, 1 - 0.1 * edge[s] * hash(s * 11 + 5), o)
  }
}

/**
 * Gives hidden long hair the waves of the visible hair: their size and length are measured on the strands that
 * followed the photo.
 */
export function wave(scene: Scene, positions: Float32Array): void {
  const { views, field } = scene
  const n = positions.length / (POINTS * 3)
  const smooth = positions.slice()
  smoothStrands(smooth, POINTS, 14)
  const seen = new Float32Array(n)
  const px = [0, 0]
  let size = 0
  let turns = 0
  let metres = 0
  let points = 0
  for (let s = 0; s < n; s++) {
    let before = 0
    for (let i = 1; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      const view = views.find((v) => v.project(positions[o], positions[o + 1], positions[o + 2], px) > 0 && v.covers(px[0], px[1]))
      if (!view || samplePlane(view.mask, px[0], px[1]) < 0.5 || -positions[o + 2] > samplePlane(view.depth, px[0], px[1]) + 0.012) continue
      seen[s] += 1 / (POINTS - 1)
      const [dx, dy] = [positions[o] - smooth[o], positions[o + 1] - smooth[o + 1]]
      const side = dx - dy * 0.3
      size += dx * dx + dy * dy
      points++
      metres += Math.hypot(positions[o] - positions[o - 3], positions[o + 1] - positions[o - 2], positions[o + 2] - positions[o - 1])
      if (side * before < 0) turns++
      before = side
    }
  }
  if (points < 500 || !turns) return
  const height = clamp(Math.sqrt(size / points) * 1.4, 0, 0.012)
  const length = clamp((2 * metres) / turns, 0.05, 0.16)
  if (height < 0.0012) return
  for (let s = 0; s < n; s++) {
    if (seen[s] > 0.5) continue
    const a = s * POINTS * 3
    // neighbours swing together because the phase follows the place of the root
    const phase = 6 * Math.sin(positions[a] * 38 + positions[a + 2] * 21) + 4 * Math.sin(positions[a + 1] * 33)
    let along = 0
    for (let i = 1; i < POINTS; i++) {
      const o = a + i * 3
      along += Math.hypot(smooth[o] - smooth[o - 3], smooth[o + 1] - smooth[o - 2], smooth[o + 2] - smooth[o - 1])
      const h = height * (1 - seen[s]) * smoothstep(0.05, 0.16, along)
      const turn = phase + (along / length) * Math.PI * 2
      positions[o] += Math.sin(turn) * h
      positions[o + 2] += Math.cos(turn) * h * 0.8
      field.push(positions, o, 0.002)
    }
  }
}
