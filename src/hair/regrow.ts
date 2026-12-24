/**
 * Shapes hair to a kind: curls of a size, coils, braids and locs. The photo uses it on the way it has found through the hair,
 * and a scan can be grown again with another kind when the photo was misread, because its strands still know the way.
 */
import type { Strands } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { clamp, smoothstep } from '@/core/linalg'
import { bundle, type Rope } from './bundle'
import { BodyField } from './field'
import { usualTexture, type HairKind, type Texture } from './kind'
import { gatherLocks, type LockShape } from './locks'
import { random, type Random } from './scalp'
import { POINTS, shorten, shuffled, smoothStrands, strandLength } from './strands'

const ROW = POINTS * 3
/** Most strands that braids may have. */
const MOST = 48000

/** How the locks of a kind hold together. `height` is the height of the hair over the skin. */
export function lockOf({ kind, size }: Texture, height: number, long: boolean): LockShape {
  switch (kind) {
    case 'curly':
      return { size: size * 0.8, hold: 0.82, radius: Math.min(size * 0.36, long ? 0.009 : Math.max(0.0025, height * 0.5)), pitch: size * 1.45 }
    case 'coily':
      return { size: 0.006, hold: 0.55, radius: 0, pitch: 0.1 }
    case 'wavy':
      return long ? { size: 0.013, hold: 0.55, radius: 0, pitch: 0.1 } : { size: 0.009, hold: 0.78, radius: clamp(height * 0.18, 0.001, 0.0035), pitch: 0.05 }
    default:
      return { size: 0.011, hold: long ? 0.45 : 0.68, radius: 0, pitch: 0.1 }
  }
}

/** Winds every single hair in tight turns, the grain of coily hair. */
export function coil(positions: Float32Array, field: BodyField, size: number, rand: Random): void {
  const n = positions.length / ROW
  const u = [0, 0, 0]
  for (let s = 0; s < n; s++) {
    const length = strandLength(positions, POINTS, s)
    const phase = rand() * 6.28
    const way = rand() < 0.5 ? -1 : 1
    // five points per turn are the fewest that still look round
    const turns = Math.min(length / size, (POINTS - 1) / 5)
    // longer hair can only show wider coils
    const r = Math.min(Math.max(size * 0.42, (length / turns) * 0.17), length * 0.14) * (0.7 + 0.6 * rand())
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

/** The ropes of braids and locs of a thickness. */
export function ropeOf({ kind, size }: Texture, ropes: number, metres: number): Rope {
  const pitch = kind === 'locs' ? size * 2.6 : size * 1.9
  const strands = clamp(Math.floor((MOST - ropes * 95) / (metres / pitch + ropes)), 6, 18)
  return { kind: kind === 'locs' ? 'loc' : 'braid', radius: size / 2, pitch, strands, fuzz: 0.2 }
}

/**
 * Grows the strands of a scan again as another kind of hair. `rest` are the base vertices that the strands lie on. Length,
 * way, colours and hairline stay as they were measured.
 */
export function regrow(model: BodyModel, strands: Strands, rest: Float32Array, kind: HairKind, seed = 1): Strands {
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
    const from: number[] = []
    const triangles = Uint16Array.from(chosen.flatMap((s) => [...strands.roots.subarray(s * 3, s * 3 + 3)]))
    const made = bundle(guides, triangles, rope, field, rand, { from })
    for (let s = 0; s < made.count; s++) {
      const g = chosen[from[s * 3]]
      const [a, b] = [from[s * 3 + 1], from[s * 3 + 2]]
      const own = 0.8 + 0.4 * rand()
      for (let i = 0; i < POINTS; i++) {
        const at = (g * POINTS + Math.round((a + ((b - a) * i) / (POINTS - 1)) * (POINTS - 1))) * 3
        for (let c = 0; c < 3; c++) made.colors[(s * POINTS + i) * 3 + c] = Math.min(255, strands.colors[at + c] * own)
      }
    }
    return made
  }
  // coils take up most of the length of the hair
  if (kind === 'coily') for (let s = 0; s < count; s++) shorten(out.positions, POINTS, 1 - 0.6 * smoothstep(0.05, 0.3, strandLength(out.positions, POINTS, s)), s * ROW)
  gatherLocks(out.positions, field, lockOf(texture, long ? 0.02 : usual * 0.4, long))
  if (kind === 'coily') coil(out.positions, field, texture.size, rand)
  return out
}

/** Strands whose roots keep a distance, the long ones first in line. */
function spread(strands: Strands, gap: number, least: number): number[] {
  const { positions, count } = strands
  const cells = new Map<string, number[]>()
  const chosen: number[] = []
  for (const s of shuffled(count, 3)) {
    if (strandLength(positions, POINTS, s) < least) continue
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
