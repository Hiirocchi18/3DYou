/**
 * Shapes hair to a kind: curls of a size, coils, braids and locs. The photo uses it on the way it has found through the hair,
 * and a scan can be grown again with another kind when the photo was misread, because its strands still know the way.
 */
import type { Strands } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { BASE, bundle, CORE, WOVEN, type Rope } from './bundle'
import { BodyField } from './field'
import { usualTexture, type HairKind, type Texture } from './kind'
import { gatherLocks, type LockShape } from './locks'
import { hash, random, type Random } from './scalp'
import { coarse, POINTS, shorten, shuffled, smoothStrands, strandLength } from './strands'

const ROW = POINTS * 3
/** Most strands that braids may have. */
const MOST = 48000

/** How the locks of a kind hold together. `height` is the height of the hair over the skin. */
export function lockOf({ kind, size }: Texture, height: number, long: boolean): LockShape {
  switch (kind) {
    case 'curly':
      return { size: size * 0.8, hold: 0.82, radius: Math.min(size * 0.36, long ? 0.009 : Math.max(0.0025, height * 0.5)), pitch: size * 1.45 }
    case 'coily':
      // small tufts that wind; without them the head would have the smooth outline of a cap
      return long ? { size: 0.006, hold: 0.55, radius: 0, pitch: 0.1 } : { size: 0.0085, hold: 0.88, radius: 0.0016, pitch: 0.011, short: true }
    case 'wavy':
      return long ? { size: 0.013, hold: 0.55, radius: 0, pitch: 0.1 } : { size: 0.009, hold: 0.78, radius: clamp(height * 0.18, 0.001, 0.0035), pitch: 0.05 }
    default:
      return { size: 0.011, hold: long ? 0.45 : 0.68, radius: 0, pitch: 0.1 }
  }
}

/**
 * Winds every single hair in tight turns, the grain of coily hair. `full` tells how dense the hair is around a strand: single coils
 * on the bare skin beside a hairline would look like dark rings, so hairs there wind less.
 */
export function coil(positions: Float32Array, field: BodyField, size: number, rand: Random, full?: (strand: number) => number): void {
  const n = positions.length / ROW
  const u = [0, 0, 0]
  for (let s = 0; s < n; s++) {
    const length = strandLength(positions, POINTS, s)
    const phase = rand() * 6.28
    const way = rand() < 0.5 ? -1 : 1
    // five points per turn are the fewest that still look round
    const turns = Math.min(length / size, (POINTS - 1) / 5)
    // longer hair can only show wider coils
    const r = Math.min(Math.max(size * 0.42, (length / turns) * 0.17), length * 0.14) * (0.7 + 0.6 * rand()) * (full ? smoothstep(0.1, 0.8, full(s)) : 1)
    const o = s * ROW
    const d = [0, 1, 2].map((c) => positions[o + ROW - 3 + c] - positions[o + c])
    const l = Math.hypot(d[0], d[1], d[2]) || 1
    const flat = Math.abs(d[1] / l) < 0.8
    u[0] = flat ? d[2] : 0
    u[1] = flat ? 0 : -d[2]
    u[2] = flat ? -d[0] : d[1]
    const m = Math.hypot(u[0], u[1], u[2]) || 1
    const w = [(d[1] * u[2] - d[2] * u[1]) / (m * l), (d[2] * u[0] - d[0] * u[2]) / (m * l), (d[0] * u[1] - d[1] * u[0]) / (m * l)]
    for (let i = 1; i < POINTS; i++) {
      const t = i / (POINTS - 1)
      const a = phase + way * t * turns * 6.28
      const grow = r * smoothstep(0, 0.25, t)
      for (let c = 0; c < 3; c++) positions[o + i * 3 + c] += ((u[c] / m) * Math.cos(a) + w[c] * Math.sin(a)) * grow
      field.push(positions, o + i * 3, 0.0006)
    }
  }
}

/** Tufts of coily hair stand out by so many metres over the usual height at most, and others stay as much below it. */
export const SPIKE = 0.006

/** Gives the tufts of short coily hair heights of their own. All of one height they would look like a cap. */
export function spike(positions: Float32Array, lock: ArrayLike<number>, field: Pick<BodyField, 'at' | 'away'>): void {
  const n: Vec3 = [0, 0, 0]
  for (let s = 0; s < lock.length; s++) {
    const more = SPIKE * (1.7 * hash(lock[s] * 17 + 9) - 0.7)
    for (let i = 1; i < POINTS; i++) {
      const o = s * ROW + i * 3
      const height = field.at(positions[o], positions[o + 1], positions[o + 2])
      // hair of a few millimetres stays as even as clippers leave it
      const k = more * clamp((height - 0.003) / 0.012, 0, 1)
      if (!k) continue
      field.away(positions[o], positions[o + 1], positions[o + 2], n)
      for (let c = 0; c < 3; c++) positions[o + c] += n[c] * k
    }
  }
}

/** The ropes of braids and locs of a thickness. */
export function ropeOf({ kind, size }: Texture, ropes: number, metres: number): Rope {
  const pitch = kind === 'locs' ? size * 2.6 : size * 1.9
  const strands = clamp(Math.floor((MOST - ropes * (BASE + CORE)) / (metres / pitch + ropes)), 6, 24)
  return { kind: kind === 'locs' ? 'loc' : 'braid', radius: size / 2, pitch, strands, fuzz: 0.2 }
}

/** Long waves and curls. The waves of a photo come from the photo, here there are none. */
const LONG: Partial<Record<HairKind, LockShape>> = {
  wavy: { size: 0.026, hold: 0.7, radius: 0.0095, pitch: 0.12, together: true },
  curly: { size: 0.021, hold: 0.88, radius: 0.0115, pitch: 0.075, together: true },
}

/** Longest coily hair that still stands out from the head, in metres. */
const AFRO = 0.115

/** Coily hair does not hang: it stands out from the head on all sides, a little the way it was combed. */
function standUp(positions: Float32Array, field: BodyField): void {
  const n: Vec3 = [0, 0, 0]
  const middle = [0, 1, 2].map((c) => {
    let sum = 0
    for (let o = c; o < positions.length; o += ROW) sum += positions[o]
    return (sum * ROW) / positions.length
  })
  for (let o = 0; o < positions.length; o += ROW) {
    const length = strandLength(positions, POINTS, o / ROW)
    const reach = Math.min(AFRO, length) * (0.88 + 0.12 * hash(o))
    field.away(positions[o], positions[o + 1], positions[o + 2], n)
    const way = [0, 1, 2].map((c) => positions[o + 12 + c] - positions[o + c])
    const l = Math.hypot(...way) || 1
    const out = [0, 1, 2].map((c) => positions[o + c] - middle[c])
    const far = Math.hypot(...out) || 1
    // hairs lean every way, which closes the parting
    const lean = [0, 1, 2].map((c) => 0.5 * n[c] + (0.6 * out[c]) / far + (0.18 * way[c]) / l + 0.6 * (hash(o + c + 1) - 0.5))
    const at = [positions[o], positions[o + 1], positions[o + 2]]
    for (let i = 1; i < POINTS; i++) {
      const t = i / (POINTS - 1)
      const d = [0, 1, 2].map((c) => lean[c] - (c === 1 ? 0.3 * t : 0))
      const m = Math.hypot(...d) || 1
      for (let c = 0; c < 3; c++) {
        at[c] += ((d[c] / m) * reach) / (POINTS - 1)
        positions[o + i * 3 + c] = at[c]
      }
    }
  }
}

/**
 * Grows the strands of a scan again as another kind of hair. `rest` are the base vertices that the strands lie on. Length,
 * way, colours and hairline stay as they were measured.
 */
export function regrow(model: BodyModel, from: Strands, rest: Float32Array, kind: HairKind, seed = 1): Strands {
  const { strands } = coarse(from)
  const field = BodyField.build(model, rest)
  const rand = random(seed)
  const texture = usualTexture(kind)
  const { count } = strands
  const out: Strands = { ...strands, positions: strands.positions.slice() }
  const lengths = Float32Array.from({ length: Math.min(400, count) }, (_, k) => strandLength(strands.positions, POINTS, Math.floor((k * count) / Math.min(400, count)))).sort()
  const usual = lengths[lengths.length >> 1] ?? 0
  const long = usual > 0.14
  // the curls that were there go first
  smoothStrands(out.positions, POINTS, 30)
  if (kind === 'braids' || kind === 'locs') {
    const chosen = spread(out, texture.size * 1.25, usual * 0.5)
    const guides = new Float32Array(chosen.length * ROW)
    chosen.forEach((s, g) => guides.set(out.positions.subarray(s * ROW, (s + 1) * ROW), g * ROW))
    const metres = chosen.reduce((sum, _, g) => sum + strandLength(guides, POINTS, g), 0)
    const rope = ropeOf(texture, chosen.length, metres)
    const parts: number[] = []
    const triangles = Uint16Array.from(chosen.flatMap((s) => [...strands.roots.subarray(s * 3, s * 3 + 3)]))
    const weave: number[] = []
    const made = bundle(guides, triangles, rope, field, rand, { from: parts, weave })
    for (let s = 0; s < made.count; s++) {
      const g = chosen[parts[s * 3]]
      const [a, b] = [parts[s * 3 + 1], parts[s * 3 + 2]]
      const own = 0.8 + 0.4 * rand()
      for (let i = 0; i < POINTS; i++) {
        const at = (g * POINTS + Math.round((a + ((b - a) * i) / (POINTS - 1)) * (POINTS - 1))) * 3
        for (let c = 0; c < 3; c++) made.colors[(s * POINTS + i) * 3 + c] = Math.min(255, strands.colors[at + c] * own * (weave[s * POINTS + i] / WOVEN))
      }
    }
    return made
  }
  // curls and coils take up a part of the length
  const taken = kind === 'coily' ? 0.6 : kind === 'curly' ? 0.28 : 0
  if (taken) for (let s = 0; s < count; s++) shorten(out.positions, POINTS, 1 - taken * smoothstep(0.05, 0.3, strandLength(out.positions, POINTS, s)), s * ROW)
  if (kind === 'coily' && usual > 0.07) standUp(out.positions, field)
  gatherLocks(out.positions, field, (long && LONG[kind]) || lockOf(texture, long ? 0.02 : usual * 0.4, long))
  if (kind === 'coily') coil(out.positions, field, texture.size, rand)
  return out
}

/** Strands whose roots keep a distance, the long ones first in line. */
function spread(strands: Strands, gap: number, least: number): number[] {
  const { positions, count } = strands
  const cells = new Map<string, number[]>()
  const chosen: number[] = []
  const order = shuffled(count, 3)
  const lengths = Float32Array.from({ length: count }, (_, s) => strandLength(positions, POINTS, s))
  // where all hair is short, short strands are taken as well, otherwise that part of the head would be bare
  for (const s of [...order.filter((s) => lengths[s] >= least), ...order.filter((s) => lengths[s] < least && lengths[s] > 0.035)]) {
    const o = s * ROW
    const [x, y, z] = [0, 1, 2].map((c) => Math.floor(positions[o + c] / gap))
    let free = true
    for (let a = -1; a <= 1 && free; a++)
      for (let b = -1; b <= 1 && free; b++)
        for (let e = -1; e <= 1 && free; e++)
          for (const k of cells.get(`${x + a},${y + b},${z + e}`) ?? []) if (Math.hypot(positions[k] - positions[o], positions[k + 1] - positions[o + 1], positions[k + 2] - positions[o + 2]) < gap) free = false
    if (!free) continue
    chosen.push(s)
    const key = `${x},${y},${z}`
    const list = cells.get(key)
    if (list) list.push(o)
    else cells.set(key, [o])
  }
  return chosen
}
