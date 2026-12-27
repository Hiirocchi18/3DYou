/**
 * Where hair grows. The hairline and the beard line are drawn once on the average head, in directions seen from
 * the middle of the skull, so that they keep their place on every head the sliders can make.
 */
import { averageShape, type BodyModel } from '@/body/BodyModel'
import { triangulate } from '@/core/mesh'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'

/** Vertices of the base mesh that mark the head, the same on every body. */
export const MARK = { top: 881, back: 5389, brow: 237, ear: 12038, wide: 7702 } as const

/** Skull as an ellipsoid: middle and half axes in metres. */
export interface Skull {
  center: Vec3
  radii: Vec3
}

export function skullOf(positions: ArrayLike<number>): Skull {
  const at = (v: number, c: number) => positions[v * 3 + c]
  const scale = (at(MARK.top, 1) - at(MARK.ear, 1)) / 0.133
  const front = at(MARK.brow, 2)
  const back = at(MARK.back, 2)
  return { center: [0, at(MARK.top, 1) - 0.111 * scale, (front + back) / 2], radii: [Math.abs(at(MARK.wide, 0)), 0.111 * scale, (front - back) / 2] }
}

export type Random = () => number

/** Small seeded generator: the same seed grows the same hair on every device. */
export function random(seed: number): Random {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A repeatable number in 0..1 for an integer. */
export const hash = (n: number): number => {
  let t = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d)
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39)
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296
}

/** Height of the hairline (share of the skull's half height) by angle from the face to the nape, in degrees. */
const HAIRLINE: readonly [number, number][] = [
  [0, 0.6], [12, 0.61], [24, 0.6], [34, 0.51], [43, 0.36], [50, 0.2], [57, 0.0], [63, -0.17], [69, -0.27], [75, -0.24], [79, -0.06],
  [85, 0.07], [94, 0.1], [102, 0.01], [108, -0.18], [115, -0.42], [125, -0.58], [138, -0.67], [155, -0.72], [180, -0.7],
]

function curve(table: readonly [number, number][], x: number): number {
  for (let i = 1; i < table.length; i++)
    if (x <= table[i][0]) {
      const t = (x - table[i - 1][0]) / (table[i][0] - table[i - 1][0])
      const s = t * t * (3 - 2 * t)
      return table[i - 1][1] + (table[i][1] - table[i - 1][1]) * (t * 0.5 + s * 0.5)
    }
  return table[table.length - 1][1]
}

/** Signed height above the hairline for a direction on the skull: positive where hair grows. */
export function aboveHairline(x: number, y: number, z: number, recede = 0): number {
  const az = Math.abs(Math.atan2(x, z)) * (180 / Math.PI)
  const temples = Math.exp(-(((az - 34) / 15) ** 2))
  return y - curve(HAIRLINE, az) - recede * (0.07 + 0.2 * temples) * (az < 75 ? 1 : 0)
}

/** Metres that hair may stand off the scalp and still count as lying on it. */
const CLOSE = 0.02

/** Whether a point of hair lies on the scalp well inside the hairline. It stays there even where the head in the photo is narrower. `q` is scratch. */
export function onScalp(head: { place: (x: number, y: number, z: number, out: Vec3) => number }, field: { at: (x: number, y: number, z: number) => number }, x: number, y: number, z: number, q: Vec3): boolean {
  if (field.at(x, y, z) > CLOSE) return false
  const l = head.place(x, y, z, q) || 1
  const above = aboveHairline(q[0] / l, q[1] / l, q[2] / l)
  // behind the ears no face is near, there all hair of the scalp stays
  return q[2] / l < -0.1 ? above > 0.06 : q[1] > 0 && above > 0.25
}

/** Share of its length that a short hair keeps: from the ears back a cut gets shorter towards the hairline instead of ending like a cap. */
export function taper(x: number, y: number, z: number): number {
  const behind = smoothstep(80, 110, Math.abs(Math.atan2(x, z)) * (180 / Math.PI))
  return 1 - 0.75 * behind * (1 - smoothstep(-0.02, 0.45, aboveHairline(x, y, z)))
}

/**
 * How full clipped hair is at a place, 0 to 1: it is cut shorter from the temples and the crown down, until skin shows at the end of the
 * sideburn, around the ears and at the nape. The forehead keeps its clear line.
 */
export function faded(x: number, y: number, z: number): number {
  const az = Math.abs(Math.atan2(x, z)) * (180 / Math.PI)
  // before the ear the sideburn goes down much further than the hair above the ear
  const above = lerp(y + SIDEBURN, aboveHairline(x, y, z), smoothstep(66, 86, az))
  return 1 - smoothstep(38, 58, az) * (1 - smoothstep(-0.1, 0.42, above))
}
const SIDEBURN = 0.27

/** How much a place belongs to the sideburn before the ear, 0 to 1. Hair is cut short there and has no room to wind. */
export function sideburn(x: number, y: number, z: number): number {
  const az = Math.abs(Math.atan2(x, z)) * (180 / Math.PI)
  return smoothstep(48, 60, az) * (1 - smoothstep(84, 94, az)) * (1 - smoothstep(-0.12, 0.12, y))
}

export interface Roots {
  count: number
  positions: Float32Array
  normals: Float32Array
  /** Three base mesh vertices per root. */
  triangles: Uint16Array
  /** Direction on the average skull, unit length. */
  places: Float32Array
}

/** Wished density (0 to 1) for a direction on the skull, a place on the average head, and the same place on this head. */
export type RootMask = (place: Vec3, vertex: Vec3, here?: Vec3) => number

/** The head of the base mesh as a bed for roots. */
export class Scalp {
  readonly model: BodyModel
  /** Triangles of the head and neck. */
  readonly triangles: Uint32Array
  /** Positions of the average body at rest. */
  readonly average: Float32Array
  readonly skull: Skull
  /** Direction from the middle of the average skull, scaled by its half axes, per base vertex. */
  readonly places: Float32Array
  readonly ears: Uint8Array

  constructor(model: BodyModel) {
    this.model = model
    this.average = model.shape(averageShape())
    this.skull = skullOf(this.average)
    const { center, radii } = this.skull
    const count = this.average.length / 3
    this.places = new Float32Array(this.average.length)
    this.ears = new Uint8Array(count)
    for (let v = 0; v < count; v++) {
      for (let c = 0; c < 3; c++) this.places[v * 3 + c] = (this.average[v * 3 + c] - center[c]) / radii[c]
      const [x, y, z] = [Math.abs(this.places[v * 3]), this.places[v * 3 + 1], this.places[v * 3 + 2]]
      // the ears are the only part of the head that stands out sideways at this height
      if (x > 0.93 && y > -0.75 && y < 0.06 && z > -0.62 && z < 0.3 && Math.hypot(x, y, z) > 1.045) this.ears[v] = 1
    }
    const low = center[1] - radii[1] * 2.1
    const all = triangulate(model.quads)
    const keep: number[] = []
    for (let t = 0; t < all.length; t += 3) if (this.average[all[t] * 3 + 1] > low && Math.abs(this.average[all[t] * 3]) < radii[0] * 1.5) keep.push(all[t], all[t + 1], all[t + 2])
    this.triangles = Uint32Array.from(keep)
  }

  /**
   * Evenly spread roots. `mask` gives the wished density (0 to 1) for a direction on the skull and a position on
   * the average head; the head itself may have any shape.
   */
  sample(positions: ArrayLike<number>, count: number, seed: number, mask: RootMask): Roots {
    const { triangles, average, places, ears } = this
    const rand = random(seed)
    const used: number[] = []
    const areas: number[] = []
    let total = 0
    const place: Vec3 = [0, 0, 0]
    const spot: Vec3 = [0, 0, 0]
    const here: Vec3 = [0, 0, 0]
    const corner = (source: ArrayLike<number>, t: number, b: Vec3, out: Vec3) => {
      for (let c = 0; c < 3; c++) out[c] = source[triangles[t] * 3 + c] * b[0] + source[triangles[t + 1] * 3 + c] * b[1] + source[triangles[t + 2] * 3 + c] * b[2]
    }
    const probes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]]
    const weigh = (t: number, b: Vec3) => {
      corner(places, t, b, place)
      corner(average, t, b, spot)
      const l = Math.hypot(place[0], place[1], place[2])
      for (let c = 0; c < 3; c++) place[c] /= l
      corner(positions, t, b, here)
      return mask(place, spot, here)
    }
    for (let t = 0; t < triangles.length; t += 3) {
      if (ears[triangles[t]] + ears[triangles[t + 1]] + ears[triangles[t + 2]] > 0) continue
      let most = 0
      for (const b of probes) most = Math.max(most, weigh(t, b))
      if (most <= 0) continue
      const a = triangleArea(average, triangles[t], triangles[t + 1], triangles[t + 2]) * most
      used.push(t)
      total += a
      areas.push(total)
    }
    const roots: Roots = { count, positions: new Float32Array(count * 3), normals: new Float32Array(count * 3), triangles: new Uint16Array(count * 3), places: new Float32Array(count * 3) }
    if (!used.length) return { ...roots, count: 0 }
    // Best of a few candidates keeps roots apart; a hash grid on the skull direction finds the neighbours.
    const size = 64
    const cells = new Map<number, number[]>()
    const key = (x: number, y: number, z: number) => Math.floor((x + 1) * 0.5 * size) + 80 * (Math.floor((y + 1) * 0.5 * size) + 80 * Math.floor((z + 1) * 0.5 * size))
    const tries = count > 20000 ? 2 : 4
    const chosen: Vec3 = [0, 0, 0]
    const p: Vec3 = [0, 0, 0]
    for (let i = 0; i < count; i++) {
      let best = -1
      let bestTriangle = used[0]
      let bestB: Vec3 = [1 / 3, 1 / 3, 1 / 3]
      for (let k = 0, guard = 0; k < tries && guard < 400; guard++) {
        const goal = rand() * total
        let lo = 0
        let hi = areas.length - 1
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (areas[mid] < goal) lo = mid + 1
          else hi = mid
        }
        const r = Math.sqrt(rand())
        const s = rand()
        const b: Vec3 = [1 - r, r * (1 - s), r * s]
        const t = used[lo]
        if (weigh(t, b) < rand()) continue
        k++
        let near = 1
        const [cx, cy, cz] = [place[0], place[1], place[2]]
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dz = -1; dz <= 1; dz++)
              for (const j of cells.get(key(cx + (dx * 2) / size, cy + (dy * 2) / size, cz + (dz * 2) / size)) ?? [])
                near = Math.min(near, (roots.places[j * 3] - cx) ** 2 + (roots.places[j * 3 + 1] - cy) ** 2 + (roots.places[j * 3 + 2] - cz) ** 2)
        if (near > best) {
          best = near
          bestTriangle = t
          bestB = b
          chosen[0] = cx
          chosen[1] = cy
          chosen[2] = cz
        }
      }
      roots.places.set(chosen, i * 3)
      const cell = key(chosen[0], chosen[1], chosen[2])
      const list = cells.get(cell)
      if (list) list.push(i)
      else cells.set(cell, [i])
      corner(positions, bestTriangle, bestB, p)
      roots.positions.set(p, i * 3)
      for (let c = 0; c < 3; c++) roots.triangles[i * 3 + c] = triangles[bestTriangle + c]
    }
    const normals = headNormals(positions, triangles)
    for (let i = 0; i < count; i++) {
      const b = barycentric(positions, roots.triangles, i * 3, roots.positions, i * 3)
      let l = 0
      for (let c = 0; c < 3; c++) {
        const n = normals[roots.triangles[i * 3] * 3 + c] * b[0] + normals[roots.triangles[i * 3 + 1] * 3 + c] * b[1] + normals[roots.triangles[i * 3 + 2] * 3 + c] * b[2]
        roots.normals[i * 3 + c] = n
        l += n * n
      }
      l = Math.sqrt(l) || 1
      for (let c = 0; c < 3; c++) roots.normals[i * 3 + c] /= l
    }
    return roots
  }

  /** Mask of the usual hairline with a soft, slightly irregular edge. */
  hairMask(options: { recede?: number; soft?: number } = {}): RootMask {
    const { recede = 0, soft = 0.05 } = options
    return ([x, y, z]) => {
      const wobble = 0.018 * (Math.sin(x * 31 + z * 17) + Math.sin(x * 57 - y * 23) * 0.6)
      return smoothstep(-soft * 0.3, soft, aboveHairline(x, y, z, recede) + wobble)
    }
  }
}

export function triangleArea(p: ArrayLike<number>, a: number, b: number, c: number): number {
  const ux = p[b * 3] - p[a * 3]
  const uy = p[b * 3 + 1] - p[a * 3 + 1]
  const uz = p[b * 3 + 2] - p[a * 3 + 2]
  const vx = p[c * 3] - p[a * 3]
  const vy = p[c * 3 + 1] - p[a * 3 + 1]
  const vz = p[c * 3 + 2] - p[a * 3 + 2]
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
}

/** Area-weighted normals for the vertices these triangles use. */
export function headNormals(p: ArrayLike<number>, triangles: ArrayLike<number>): Float32Array {
  const out = new Float32Array(p.length)
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t] * 3, triangles[t + 1] * 3, triangles[t + 2] * 3]
    const ux = p[b] - p[a]
    const uy = p[b + 1] - p[a + 1]
    const uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a]
    const vy = p[c + 1] - p[a + 1]
    const vz = p[c + 2] - p[a + 2]
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    for (const v of [a, b, c]) {
      out[v] += nx
      out[v + 1] += ny
      out[v + 2] += nz
    }
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2])
    if (l > 0) for (let c = 0; c < 3; c++) out[i + c] /= l
  }
  return out
}

/** Weights of the point (projected onto the plane of the triangle) for the triangle's corners. */
export function barycentric(positions: ArrayLike<number>, triangles: ArrayLike<number>, t: number, point: ArrayLike<number>, at: number): Vec3 {
  const [a, b, c] = [triangles[t] * 3, triangles[t + 1] * 3, triangles[t + 2] * 3]
  let uu = 0
  let uv = 0
  let vv = 0
  let wu = 0
  let wv = 0
  for (let k = 0; k < 3; k++) {
    const u = positions[b + k] - positions[a + k]
    const v = positions[c + k] - positions[a + k]
    const w = point[at + k] - positions[a + k]
    uu += u * u
    uv += u * v
    vv += v * v
    wu += w * u
    wv += w * v
  }
  const d = uu * vv - uv * uv || 1e-20
  const s = clamp((vv * wu - uv * wv) / d, -0.05, 1.05)
  const r = clamp((uu * wv - uv * wu) / d, -0.05, 1.05)
  return [1 - s - r, s, r]
}
