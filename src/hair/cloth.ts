/**
 * Long hair lies on what the avatar wears, and a sweater stands a few centimetres off the body. The garments of a scan are
 * laid into a coarse grid that knows how thick the clothes are around the shoulders, and strands are lifted onto them.
 */
import type { FittedGarment, ScanGarment } from '@/avatar/types'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import { hash } from './scalp'
import type { Sight } from './skin'
import { POINTS } from './strands'

/** Metres per cell, and the thickest cloth that hair is lifted onto: what stands off further is a hood or a sleeve. */
const CELL = 0.01
const MOST = 0.075
/** Metres above the outside of the cloth. Hair is drawn nearer than it is (`ON_TOP`), so it may lie a little lower and keeps its shape. */
const SUNK = -0.004
/** Metres below the neck that hair reaches at most. */
const REACH = 0.65
/** Clothes that hair can lie on. */
const LAID = new Set(['top', 'dress', 'outer'])

/** Outer points of the clothes near the shoulders and the back, at rest on a body. */
export function clothPoints(garments: ScanGarment[], body: ArrayLike<number>, neck: number): Float32Array {
  const out: number[] = []
  for (const g of garments) {
    if (!LAID.has(g.slot)) continue
    for (let i = 0; i < g.offsets.length; i += 3) {
      const p = [0, 1, 2].map((c) => g.offsets[i + c] + body[g.bindIds[i] * 3 + c] * g.bindWeights[i] + body[g.bindIds[i + 1] * 3 + c] * g.bindWeights[i + 1] + body[g.bindIds[i + 2] * 3 + c] * g.bindWeights[i + 2])
      if (p[1] > neck - REACH) out.push(...p)
    }
  }
  return Float32Array.from(out)
}

/** The same of clothes that are fitted to a body already. Wide triangles count with their middle too. */
export function wornPoints(garments: FittedGarment[], neck: number): Float32Array {
  const out: number[] = []
  const low = neck - REACH
  for (const { slot, parts } of garments) {
    if (!LAID.has(slot)) continue
    for (const { mesh } of parts) {
      const { positions: p, indices } = mesh
      for (let i = 0; i < p.length; i += 3) if (p[i + 1] > low) out.push(p[i], p[i + 1], p[i + 2])
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3]
        if (p[a + 1] < low || Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]) < CELL * 1.5) continue
        for (let k = 0; k < 3; k++) out.push((p[a + k] + p[b + k] + p[c + k]) / 3)
      }
    }
  }
  return Float32Array.from(out)
}

/** How thick the clothes are at every place near the body, at rest. */
export class ClothLayer {
  private constructor(
    readonly lo: Vec3,
    readonly size: number[],
    readonly thick: Float32Array,
  ) {}

  /** Gives a layer that has come from a worker its methods back. */
  static from({ lo, size, thick }: Pick<ClothLayer, 'lo' | 'size' | 'thick'>): ClothLayer {
    return new ClothLayer(lo, size, thick)
  }

  /** `points` lie on the clothes, see `clothPoints`. */
  static build(points: Float32Array, field: BodyField): ClothLayer | null {
    if (!points.length) return null
    const [lo, hi]: [Vec3, Vec3] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
    for (let i = 0; i < points.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], points[i])
      hi[i % 3] = Math.max(hi[i % 3], points[i])
    }
    const size = lo.map((v, c) => Math.ceil((hi[c] - v) / CELL) + 5)
    const [nx, ny, nz] = size
    const slab = nx * ny
    let thick: Float32Array = new Float32Array(slab * nz)
    const cell = (x: number, y: number, z: number) => Math.round((x - lo[0]) / CELL) + 2 + nx * (Math.round((y - lo[1]) / CELL) + 2) + slab * (Math.round((z - lo[2]) / CELL) + 2)
    const n: Vec3 = [0, 0, 0]
    for (let i = 0; i < points.length; i += 3) {
      let [x, y, z] = [points[i], points[i + 1], points[i + 2]]
      const far = field.at(x, y, z)
      if (far < 0.001 || far > MOST) continue
      field.away(x, y, z, n)
      // the whole way from the cloth to the skin knows how thick the cloth is
      for (let d = far; d > -CELL; d -= CELL * 0.8) {
        const j = cell(x, y, z)
        if (far > (thick[j] ?? Infinity)) thick[j] = far
        x -= n[0] * CELL * 0.8
        y -= n[1] * CELL * 0.8
        z -= n[2] * CELL * 0.8
      }
    }
    // cells between the vertices take the value of their neighbours, and hems end softly
    for (let round = 0; round < 2; round++) {
      const next = thick.slice()
      for (let z = 1; z < nz - 1; z++)
        for (let y = 1; y < ny - 1; y++)
          for (let x = 1; x < nx - 1; x++) {
            const j = x + nx * y + slab * z
            const most = Math.max(thick[j - 1], thick[j + 1], thick[j - nx], thick[j + nx], thick[j - slab], thick[j + slab])
            next[j] = Math.max(thick[j], most * (round ? 0.75 : 0.95))
          }
      thick = next
    }
    return new ClothLayer(lo, size, thick)
  }

  /** Thickness in metres, 0 where nothing is worn. */
  at(x: number, y: number, z: number): number {
    const { lo, size, thick } = this
    const [nx, ny, nz] = size
    const fx = (x - lo[0]) / CELL + 2
    const fy = (y - lo[1]) / CELL + 2
    const fz = (z - lo[2]) / CELL + 2
    if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) return 0
    const [a, b, c] = [fx | 0, fy | 0, fz | 0]
    const [tx, ty, tz] = [fx - a, fy - b, fz - c]
    const j = a + nx * (b + ny * c)
    let sum = 0
    for (let k = 0; k < 8; k++) sum += thick[j + (k & 1) + (k & 2 ? nx : 0) + (k & 4 ? nx * ny : 0)] * (k & 1 ? tx : 1 - tx) * (k & 2 ? ty : 1 - ty) * (k & 4 ? tz : 1 - tz)
    return sum
  }
}

/** Whether hair that lies on the one would lie the same on the other. `points` holds x, y, z and anything fourth. */
export function sameFor(points: Float32Array, a: ClothLayer | null, b: ClothLayer | null): boolean {
  let other = 0
  for (let i = 0; i < points.length; i += 4) {
    const [x, y, z] = [points[i], points[i + 1], points[i + 2]]
    if (Math.abs((a?.at(x, y, z) ?? 0) - (b?.at(x, y, z) ?? 0)) > 0.004) other++
  }
  return other <= points.length / 4 / 200
}

/** Braids are laid from short pieces: the scalp triangle of the braid that each belongs to, and how far along it begins. */
export interface Braids {
  roots: ArrayLike<number>
  starts: Float32Array
}

/**
 * Lifts strands that would run through the clothes. `sight` knows from where the photo was taken: lifted
 * towards there hair keeps the outline that it has in the photo, while a thick scarf would push it aside.
 */
export function layOnCloth(positions: Float32Array, count: number, cloth: ClothLayer, field: BodyField, neck: number, braids: Braids | null = null, ridge = Infinity, sight: Sight | null = null): void {
  if (braids) return liftBraids(positions, count, braids, field, neck, cloth, sight)
  const move = new Float32Array(POINTS * 3)
  const p = new Float32Array(3)
  for (let s = 0; s < count; s++) {
    const o = s * POINTS * 3
    if (positions[o + (POINTS - 1) * 3 + 1] > neck + 0.06 && positions[o + 1] > neck + 0.06) continue
    // where a strand comes to lie after the first time the clothes may be thicker
    if (lift(positions, o, s, move, p, cloth, field, neck, ridge, sight)) lift(positions, o, s, move, p, cloth, field, neck, ridge, sight)
  }
}

const WAY: Vec3 = [0, 0, 0]

/** Lifts one strand onto the clothes. Returns false when it did not touch them. */
function lift(positions: Float32Array, o: number, s: number, move: Float32Array, p: Float32Array, cloth: ClothLayer, field: BodyField, neck: number, ridge: number, sight: Sight | null): boolean {
  let along = 0
  let any = false
  move.fill(0)
  for (let i = 1; i < POINTS; i++) {
    const a = o + i * 3
    along += Math.hypot(positions[a] - positions[a - 3], positions[a + 1] - positions[a - 2], positions[a + 2] - positions[a - 1])
    const thick = cloth.at(positions[a], positions[a + 1], positions[a + 2]) * smoothstep(0.03, 0.09, along)
    if (thick < 0.002) continue
    const d = field.at(positions[a], positions[a + 1], positions[a + 2])
    // strands keep the order in which they lay over each other
    const goal = thick + SUNK + 0.003 * hash(s * 3 + 1) + clamp(d, 0, 0.03) * 0.25
    if (d >= goal) continue
    for (let c = 0; c < 3; c++) p[c] = positions[a + c]
    if (sight && p[1] < neck + 0.08 && field.pushTowards(p, 0, goal, sight.way(p[1], along, WAY))) {
      // it lies on the clothes now
    } else if (p[1] < neck) field.pushBack(p, 0, goal, ridge)
    else field.push(p, 0, goal)
    for (let c = 0; c < 3; c++) move[i * 3 + c] = p[c] - positions[a + c]
    any = true
  }
  if (!any) return false
  // a strand moves as a whole, so the points before and after the cloth go along part of the way
  for (let round = 0; round < 4; round++)
    for (const dir of [1, -1])
      for (let k = 1; k < POINTS - 1; k++) {
        const i = dir > 0 ? k + 1 : POINTS - 1 - k
        const [a, b] = [i * 3, (i - dir) * 3]
        const [here, there] = [Math.hypot(move[a], move[a + 1], move[a + 2]), Math.hypot(move[b], move[b + 1], move[b + 2]) * 0.72]
        if (there > here) for (let c = 0; c < 3; c++) move[a + c] += (move[b + c] * 0.72 - move[a + c]) * 0.6
      }
  for (let i = 3; i < POINTS * 3; i++) positions[o + i] += move[i]
  // points that only went along may have ended in an arm
  for (let i = 3; i < POINTS; i++) if (move[i * 3] || move[i * 3 + 1] || move[i * 3 + 2]) field.push(positions, o + i * 3, 0.003)
  return true
}

/** Metres along a braid that move together. */
const STIFF = 0.035
/** Half the width of a braid. */
const BRAID = 0.006

/** A braid moves as one, otherwise its pieces would come apart. */
function liftBraids(positions: Float32Array, count: number, { roots, starts }: Braids, field: BodyField, neck: number, cloth: ClothLayer, sight: Sight | null): void {
  const ropes = new Map<string, number[]>()
  for (let s = 0; s < count; s++) {
    const key = `${roots[s * 3]} ${roots[s * 3 + 1]} ${roots[s * 3 + 2]}`
    const list = ropes.get(key)
    if (list) list.push(s)
    else ropes.set(key, [s])
  }
  const n: Vec3 = [0, 0, 0]
  for (const list of ropes.values()) {
    list.sort((a, b) => starts[a] - starts[b])
    const bins = Math.ceil((starts[list[list.length - 1]] + 0.001) / STIFF) + 2
    const sums = new Float32Array(bins * 4)
    for (const s of list) {
      const m = (s * POINTS + (POINTS >> 1)) * 3
      const [x, y, z] = [positions[m], positions[m + 1], positions[m + 2]]
      const thick = cloth.at(x, y, z)
      // the whole width of the braid lies on the cloth
      const far = thick < 0.002 ? 0 : (thick + BRAID) * (1 - smoothstep(thick * 0.6, thick * 1.8 + 2 * BRAID, field.at(x, y, z)))
      field.away(x, y, z, n)
      // on the back it goes straight backwards, so that it does not come out beside the shoulder
      if (y < neck && n[2] < 0.1) n[0] = n[1] = 0
      else if (sight) {
        sight.way(y, starts[s], WAY)
        if (n[0] * WAY[0] + n[1] * WAY[1] + n[2] * WAY[2] > 0.2) for (let c = 0; c < 3; c++) n[c] = WAY[c]
      }
      const at = Math.round(starts[s] / STIFF) * 4
      for (let c = 0; c < 3; c++) sums[at + c] += n[c] * far
      sums[at + 3]++
    }
    const way = new Float32Array(bins * 3)
    for (let b = 1; b < bins; b++) for (let c = 0; c < 3; c++) way[b * 3 + c] = sums[b * 4 + 3] ? sums[b * 4 + c] / sums[b * 4 + 3] : way[b * 3 - 3 + c]
    for (let round = 0; round < 2; round++) for (let b = 1; b < bins; b++) for (let c = 0; c < 3; c++) way[b * 3 + c] = (way[b * 3 - 3 + c] + 2 * way[b * 3 + c] + way[Math.min(bins - 1, b + 1) * 3 + c]) / 4
    for (const s of list) {
      const f = starts[s] / STIFF
      const b = Math.floor(f)
      for (let c = 0; c < 3; c++) {
        const by = way[b * 3 + c] + (way[b * 3 + 3 + c] - way[b * 3 + c]) * (f - b)
        for (let i = 0; i < POINTS; i++) positions[(s * POINTS + i) * 3 + c] += by
      }
    }
  }
}
