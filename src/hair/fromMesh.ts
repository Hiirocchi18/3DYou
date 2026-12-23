/**
 * Turns a modelled hair mesh into strands. Mesh2Hair (MIT, vendor/mesh2hair) finds the hair on the model, solves
 * the flow of its surface and draws the first, short strands on it. A wearable groom needs more than that: every
 * strand has to start in the scalp and run to the end of its lock. So its result serves as a map of directions
 * here, along which full strands are followed back to the scalp and on to their tips.
 */
import { BufferAttribute, BufferGeometry, Color, DataTexture, Group, Mesh, MeshStandardMaterial, RGBAFormat, SRGBColorSpace } from 'three'
import type { Strands } from '@/avatar/types'
import type { Vec3 } from '@/core/vec'
import type { Bed } from './grow'
import { createDefaultPipelineConfig, extractIntermediateSurface, segmentHairVolume, solveSurfaceFlowField, traceStrandCloud } from './mesh2hair.js'
import { random, type Random, type Roots } from './scalp'
import { multiply, POINTS, resample, smoothStrands } from './strands'

/** A part of a hair model, in metres and in place on the body. */
export interface HairPiece {
  positions: Float32Array
  indices: Uint32Array
  uvs: Float32Array | null
  /** Colour picture, sRGB, first row at v = 0. */
  picture: { width: number; height: number; data: Uint8Array } | null
  /** Linear RGB. Multiplies the picture. */
  color: Vec3
}

export interface MeshHairOptions {
  guides?: number
  onProgress?: (share: number) => void
  /** Called between steps. Throws when the work is no longer wanted. */
  check?: () => void
  seed?: number
}

/** Guides on the scalp with the colour of the mesh at each point. */
export interface MeshGuides {
  guides: Float32Array
  roots: Uint16Array<ArrayBuffer>
  /** Linear RGB per point. */
  colors: Float32Array
}

/** Where the flow is known: cells of this size in metres. */
const CELL = 0.007
const STEP = 0.004
/** Farthest that a strand may stay hidden between scalp and surface of the hair. */
const REACH = 0.075
const LONGEST = 0.95

export function guidesFromMesh(pieces: HairPiece[], bed: Bed, options: MeshHairOptions = {}): MeshGuides {
  const { guides: wanted = 2400, onProgress = () => {}, check = () => {}, seed = 5 } = options
  const cloud = flowOf(pieces, bed, (share) => {
    check()
    onProgress(share * 0.75)
  })
  check()
  const beds = bed.scalp.sample(bed.rest, 7000, 9, bed.scalp.hairMask())
  const clean = orient(nearMesh(cloud, pieces), beds)
  const flow = new Flow(clean.positions, clean.colors, clean.points)
  const found = follow(flow, bed, beds, wanted, random(seed), (share) => {
    check()
    onProgress(0.75 + share * 0.2)
  })
  if (found.roots.length < 150) throw new Error('No hair was found in this model. It must sit on the head of the avatar and be shaped like hair.')
  return found
}

/** Strands from a mesh, coloured like it. */
export function strandsFromPieces(pieces: HairPiece[], bed: Bed, options: MeshHairOptions = {}): Strands {
  const { guides, roots, colors } = guidesFromMesh(pieces, bed, options)
  const rand = random((options.seed ?? 5) + 1)
  const each = Math.max(6, Math.min(24, Math.round(40000 / (roots.length / 3))))
  const positions = multiply(guides, POINTS, { each, root: 0.0042, tip: 0.0045, ragged: 0.3, frizz: 0.0008 }, rand)
  const count = positions.length / (POINTS * 3)
  const strands: Strands = { count, points: POINTS, positions, colors: new Uint8Array(count * POINTS * 3), radii: new Float32Array(count), roots: new Uint16Array(count * 3) }
  for (let s = 0; s < count; s++) {
    const g = Math.floor(s / each)
    strands.roots.set(roots.subarray(g * 3, g * 3 + 3), s * 3)
    strands.radii[s] = 0.00006 * (0.8 + 0.4 * rand())
    const tone = 0.8 + 0.4 * rand()
    for (let k = 0; k < POINTS * 3; k++) strands.colors[s * POINTS * 3 + k] = Math.max(1, Math.min(255, Math.round(255 * colors[g * POINTS * 3 + k] * tone)))
    bed.field.push(positions, s * POINTS * 3 + 3, 0.0004)
  }
  options.onProgress?.(1)
  return strands
}

/** Short strands on the surface of the hair, colours as linear RGB. */
interface Cloud {
  positions: Float32Array
  colors: Float32Array
  points: number
}

/** Leaves out strands that shoot away from the mesh. */
function nearMesh({ positions, colors, points }: Cloud, pieces: HairPiece[]): Cloud {
  const size = 0.014
  const key = (x: number, y: number, z: number) => Math.floor(x / size) + 512 + 1024 * (Math.floor(y / size) + 512 + 1024 * (Math.floor(z / size) + 512))
  const full = new Set<number>()
  const mark = (x: number, y: number, z: number) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) full.add(key(x + i * size, y + j * size, z + k * size))
  }
  for (const { positions: p, indices } of pieces)
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3]
      const long = Math.max(Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]), Math.hypot(p[a] - p[c], p[a + 1] - p[c + 1], p[a + 2] - p[c + 2]))
      const n = Math.min(12, Math.ceil(long / size))
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= n - i; j++) {
          const [u, v] = [i / n, j / n]
          mark(p[a] + (p[b] - p[a]) * u + (p[c] - p[a]) * v, p[a + 1] + (p[b + 1] - p[a + 1]) * u + (p[c + 1] - p[a + 1]) * v, p[a + 2] + (p[b + 2] - p[a + 2]) * u + (p[c + 2] - p[a + 2]) * v)
        }
    }
  const row = points * 3
  const kept: number[] = []
  for (let s = 0; s < positions.length; s += row) {
    let away = 0
    for (let i = s; i < s + row; i += 3) if (!full.has(key(positions[i], positions[i + 1], positions[i + 2]))) away++
    if (away < points * 0.15) kept.push(s)
  }
  const out: Cloud = { positions: new Float32Array(kept.length * row), colors: new Float32Array(kept.length * row), points }
  kept.forEach((s, k) => {
    out.positions.set(positions.subarray(s, s + row), k * row)
    out.colors.set(colors.subarray(s, s + row), k * row)
  })
  return out
}

/**
 * Turns the strands so that all run from root to tip. A single one cannot tell, but its end that is closer to the
 * scalp gives a hint, and strands that lie together must agree.
 */
function orient(cloud: Cloud, beds: Roots): Cloud {
  const { positions, colors, points } = cloud
  const row = points * 3
  const count = positions.length / row
  const size = 0.013
  const hint = new Float32Array(count)
  const sign = new Int8Array(count)
  const toScalp = (o: number) => {
    let best = Infinity
    for (let r = 0; r < beds.count; r += 4) best = Math.min(best, (beds.positions[r * 3] - positions[o]) ** 2 + (beds.positions[r * 3 + 1] - positions[o + 1]) ** 2 + (beds.positions[r * 3 + 2] - positions[o + 2]) ** 2)
    return Math.sqrt(best)
  }
  const index = new Map<number, number>()
  const cellOf = new Uint32Array(count * points)
  for (let i = 0; i < count * points; i++) {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]].map((v) => Math.floor(v / size) + 512)
    const key = x + 1024 * (y + 1024 * z)
    let c = index.get(key)
    if (c === undefined) index.set(key, (c = index.size))
    cellOf[i] = c
  }
  for (let s = 0; s < count; s++) {
    const o = s * row
    const [a, b] = [toScalp(o), toScalp(o + row - 3)]
    const long = Math.hypot(positions[o] - positions[o + row - 3], positions[o + 1] - positions[o + row - 2], positions[o + 2] - positions[o + row - 1])
    // the direction that Mesh2Hair found counts a little, where the ends do not tell
    hint[s] = Math.max(-1, Math.min(1, (b - a) / Math.max(0.01, long))) + 0.08
    sign[s] = hint[s] < 0 ? -1 : 1
  }
  const flow = new Float32Array(index.size * 3)
  for (let round = 0; round < 24; round++) {
    flow.fill(0)
    const each = (s: number, visit: (cell: number, x: number, y: number, z: number) => void) => {
      for (let i = 1; i < points; i += 2) {
        const o = s * row + i * 3
        visit(cellOf[s * points + i] * 3, positions[o] - positions[o - 3], positions[o + 1] - positions[o - 2], positions[o + 2] - positions[o - 1])
      }
    }
    for (let s = 0; s < count; s++) {
      const w = sign[s] * (0.15 + Math.abs(hint[s]))
      each(s, (c, x, y, z) => {
        flow[c] += x * w
        flow[c + 1] += y * w
        flow[c + 2] += z * w
      })
    }
    let turned = 0
    for (let s = 0; s < count; s++) {
      let sum = 0
      let size = 1e-9
      each(s, (c, x, y, z) => {
        const l = Math.hypot(flow[c], flow[c + 1], flow[c + 2]) || 1
        sum += (flow[c] * x + flow[c + 1] * y + flow[c + 2] * z) / l
        size += Math.hypot(x, y, z)
      })
      const next = sum / size + hint[s] * 0.35 < 0 ? -1 : 1
      if (next !== sign[s]) turned++
      sign[s] = next
    }
    if (turned < count * 0.002) break
  }
  for (let s = 0; s < count; s++) {
    if (sign[s] > 0) continue
    for (const list of [positions, colors])
      for (let i = 0; i < points >> 1; i++)
        for (let c = 0; c < 3; c++) {
          const a = s * row + i * 3 + c
          const b = s * row + (points - 1 - i) * 3 + c
          ;[list[a], list[b]] = [list[b], list[a]]
        }
  }
  return cloud
}

/** Runs Mesh2Hair on the hair and the bust below it. Positions come back in metres. */
function flowOf(pieces: HairPiece[], bed: Bed, onStage: (share: number) => void): Cloud {
  const { rest, scalp } = bed
  const scene = new Group()
  const low = scalp.skull.center[1] - 0.3
  const all = scalp.model.quads
  const bust: number[] = []
  for (let q = 0; q < all.length; q += 4) {
    let keep = true
    for (let k = 0; k < 4; k++) keep &&= rest[all[q + k] * 3 + 1] > low && Math.abs(rest[all[q + k] * 3]) < 0.2
    if (keep) bust.push(all[q], all[q + 1], all[q + 2], all[q], all[q + 2], all[q + 3])
  }
  // Mesh2Hair tells hair from skin by a key colour
  scene.add(part({ positions: Float32Array.from(rest), indices: Uint32Array.from(bust), uvs: null, picture: null, color: [0, 1, 0] }))
  for (const piece of pieces) scene.add(part(piece))
  try {
    onStage(0.02)
    const config = createDefaultPipelineConfig()
    const raw = extractIntermediateSurface(scene, 'hair')
    onStage(0.12)
    const surface = solveSurfaceFlowField(raw)
    onStage(0.3)
    const segmentation = { ...config.segmentation, facialHairMode: 'none' as const, enableMustache: 'off', enableBeard: 'off', enableStubble: 'off', enableEyebrows: 'off' } as const
    // it guesses which faces are hair; here that is known: the bust comes first, then the hair
    const known = new Int8Array(surface.totalTriangles).fill(1, bust.length / 3)
    const total = bust.length / 3 + pieces.reduce((sum, p) => sum + p.indices.length / 3, 0)
    const volume = segmentHairVolume(surface, total === known.length ? { ...segmentation, manualTriangleOverrides: known } : segmentation)
    onStage(0.5)
    // strands inside the head are of no harm here, they only have to show the way: its collision test, most of
    // the work, is left out
    const cloud = traceStrandCloud(surface, { ...volume, projectOutsideMannequinSkin: undefined }, { ...config.trace, autoCleanInterior: false, generationMethod: 'flowField', scalpUnderlayerRatio: 0, strandCount: 9000 })
    onStage(1)
    const { normalizationScale: scale, normalizationOffset: offset } = surface
    const positions = cloud.positions.slice()
    for (let i = 0; i < positions.length; i++) positions[i] = positions[i] / scale - offset[i % 3]
    const keep = cloud.strandGroupIds
    if (!keep.some((g) => g !== 0)) return { positions, colors: cloud.colors, points: cloud.pointsPerStrand }
    const row = cloud.pointsPerStrand * 3
    const pick = (from: Float32Array) => {
      const out: number[] = []
      for (let s = 0; s < cloud.strandCount; s++) if (!keep[s]) for (let k = 0; k < row; k++) out.push(from[s * row + k])
      return Float32Array.from(out)
    }
    return { positions: pick(positions), colors: pick(cloud.colors), points: cloud.pointsPerStrand }
  } finally {
    scene.traverse((o) => {
      if (!(o instanceof Mesh)) return
      const material = o.material as MeshStandardMaterial
      ;(o.geometry as BufferGeometry).dispose()
      material.map?.dispose()
      material.dispose()
    })
  }
}

function part({ positions, indices, uvs, picture, color }: HairPiece): Mesh {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  if (uvs) geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  const material = new MeshStandardMaterial({ color: new Color(...color) })
  if (picture && uvs) {
    const map = new DataTexture(picture.data, picture.width, picture.height, RGBAFormat)
    map.colorSpace = SRGBColorSpace
    map.needsUpdate = true
    material.map = map
  }
  return new Mesh(geometry, material)
}

/** Direction, surface and colour of the hair near a point, gathered from short strands. */
class Flow {
  /** Per cell: count, sum of positions, of directions and of colours. */
  readonly cells = new Map<number, Float64Array>()
  /** Direction at the last `read`, unit length, and the mean position of the hair there. */
  readonly way: Vec3 = [0, 0, 0]
  readonly middle: Vec3 = [0, 0, 0]
  readonly color: Vec3 = [0, 0, 0]

  constructor(
    readonly positions: Float32Array,
    colors: Float32Array,
    readonly points: number,
  ) {
    const d: Vec3 = [0, 0, 0]
    for (let i = 0; i < positions.length; i += 3) {
      const at = (i / 3) % points
      const a = at ? i - 3 : i
      const b = at < points - 1 ? i + 3 : i
      for (let c = 0; c < 3; c++) d[c] = positions[b + c] - positions[a + c]
      const l = Math.hypot(d[0], d[1], d[2])
      if (!(l > 1e-6)) continue
      const key = Flow.key(positions[i], positions[i + 1], positions[i + 2])
      let cell = this.cells.get(key)
      if (!cell) this.cells.set(key, (cell = new Float64Array(10)))
      cell[0]++
      for (let c = 0; c < 3; c++) {
        cell[1 + c] += positions[i + c]
        cell[4 + c] += d[c] / l
        cell[7 + c] += colors[i + c]
      }
    }
  }

  static key(x: number, y: number, z: number): number {
    return Math.floor(x / CELL) + 512 + 1024 * (Math.floor(y / CELL) + 512 + 1024 * (Math.floor(z / CELL) + 512))
  }

  /** Reads the flow around a point. Returns how much hair is near, 0 when there is none. */
  read(x: number, y: number, z: number): number {
    const { way, middle, color } = this
    way.fill(0)
    middle.fill(0)
    color.fill(0)
    let total = 0
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          const cell = this.cells.get(Flow.key(x + i * CELL, y + j * CELL, z + k * CELL))
          if (!cell) continue
          const n = cell[0]
          const d = (cell[1] / n - x) ** 2 + (cell[2] / n - y) ** 2 + (cell[3] / n - z) ** 2
          const w = Math.exp(-d / (CELL * CELL * 0.8))
          total += w * Math.min(1, n / 2)
          for (let c = 0; c < 3; c++) {
            middle[c] += cell[1 + c] * w
            way[c] += cell[4 + c] * w
            color[c] += cell[7 + c] * w
          }
          this.count += n * w
        }
    const n = this.count
    this.count = 0
    if (!(n > 0)) return 0
    const l = Math.hypot(way[0], way[1], way[2])
    for (let c = 0; c < 3; c++) {
      middle[c] /= n
      color[c] /= n
      way[c] = l > 1e-9 ? way[c] / l : 0
    }
    // hair that runs both ways here gives no direction
    return l / n < 0.15 ? Math.min(total, 0.05) : total
  }
  private count = 0
}

function follow(flow: Flow, bed: Bed, beds: Roots, wanted: number, rand: Random, onStage: (share: number) => void): MeshGuides {
  const { field } = bed
  const visits = new Map<number, number>()
  const total = flow.positions.length / 3
  const row = POINTS * 3
  const guides = new Float32Array(wanted * row)
  const colors = new Float32Array(wanted * row)
  const roots = new Uint16Array(wanted * 3)
  const back = new Float32Array(3 * 400)
  const path = new Float32Array(3 * 900)
  let made = 0
  const tries = wanted * 12
  for (let k = 0; k < tries && made < wanted; k++) {
    if (k % 2000 === 0) onStage(k / tries)
    const seed = Math.floor(rand() * total) * 3
    const [x, y, z] = [flow.positions[seed], flow.positions[seed + 1], flow.positions[seed + 2]]
    // the limit rises with the tries, so that thin places fill first
    if ((visits.get(Flow.key(x, y, z)) ?? 0) > 1 + (k / tries) * 14) continue
    const before = walk(flow, field, [x, y, z], -1, back, 400)
    // places on the way back that have scalp below: the strand may come out from under the others at any of them
    let root = -1
    let from = 0
    for (let attempt = 0; attempt < 5 && root < 0; attempt++) {
      from = attempt < 4 ? Math.floor(rand() * before) : before - 1
      if (field.at(back[from * 3], back[from * 3 + 1], back[from * 3 + 2]) > REACH) continue
      root = rootFor(beds, back, from, from + 1 < before ? from + 1 : from)
    }
    if (root < 0) continue
    let n = rise(beds, root, back, from, path)
    for (let i = from - 1; i >= 0; i--, n++) for (let c = 0; c < 3; c++) path[n * 3 + c] = back[i * 3 + c]
    n += walk(flow, field, [x, y, z], 1, path.subarray((n - 1) * 3), 880 - n) - 1
    const at = made * row
    resample(path, n, POINTS, guides, at)
    let length = 0
    for (let i = 1; i < n; i++) length += Math.hypot(path[i * 3] - path[i * 3 - 3], path[i * 3 + 1] - path[i * 3 - 2], path[i * 3 + 2] - path[i * 3 - 1])
    if (length < 0.012 || length > LONGEST) continue
    for (let c = 0; c < 3; c++) roots[made * 3 + c] = beds.triangles[root * 3 + c]
    for (let i = 0; i < n; i++) {
      const key = Flow.key(path[i * 3], path[i * 3 + 1], path[i * 3 + 2])
      visits.set(key, (visits.get(key) ?? 0) + 1)
    }
    for (let i = 0, known = -1; i < POINTS; i++) {
      const o = at + i * 3
      if (flow.read(guides[o], guides[o + 1], guides[o + 2]) > 0) {
        colors.set(flow.color, o)
        // points before the first known colour take it too
        if (known < 0) for (let j = 0; j < i; j++) colors.set(flow.color, at + j * 3)
        known = i
      } else if (known >= 0) colors.copyWithin(o, at + known * 3, at + known * 3 + 3)
    }
    made++
  }
  const kept = guides.slice(0, made * row)
  smoothStrands(kept, POINTS, 2, 0.5)
  for (let g = 0; g < made; g++) for (let i = 1; i < POINTS; i++) field.push(kept, (g * POINTS + i) * 3, Math.min(0.002, 0.0003 + i * 0.0004))
  return { guides: kept, roots: roots.slice(0, made * 3), colors: colors.slice(0, made * row) }
}

/** Follows the flow from a point, forwards or backwards. Returns the number of points written, the start included. */
function walk(flow: Flow, field: Bed['field'], start: Vec3, sign: 1 | -1, out: Float32Array, most: number): number {
  const p: Vec3 = [...start]
  const d: Vec3 = [0, 0, 0]
  out.set(p, 0)
  if (!flow.read(p[0], p[1], p[2])) return 1
  for (let c = 0; c < 3; c++) d[c] = flow.way[c] * sign
  let n = 1
  let lost = 0
  for (; n < most; n++) {
    const near = flow.read(p[0] + d[0] * STEP, p[1] + d[1] * STEP, p[2] + d[2] * STEP)
    const agree = (d[0] * flow.way[0] + d[1] * flow.way[1] + d[2] * flow.way[2]) * sign
    // a parting or a crown: hair on the other side runs the other way
    if (near > 0.1 && agree < -0.2) break
    lost = near > 0.1 ? 0 : lost + 1
    if (lost > (sign > 0 ? 3 : 4)) break
    let l = 0
    for (let c = 0; c < 3; c++) {
      if (!lost) d[c] = d[c] * 0.55 + (flow.way[c] * sign * 0.45 + (flow.middle[c] - p[c]) * 6)
      l += d[c] * d[c]
    }
    l = Math.sqrt(l) || 1
    for (let c = 0; c < 3; c++) {
      d[c] /= l
      p[c] += d[c] * STEP
    }
    out.set(p, n * 3)
    if (sign < 0 && field.at(p[0], p[1], p[2]) < 0.003) return n + 1
  }
  // steps past the end of the hair do not count
  return Math.max(1, n - lost)
}

/** The bed for a strand that has to pass a point of the surface: below it and a little way back. */
function rootFor(beds: Roots, path: Float32Array, at: number, behind: number): number {
  const p = at * 3
  const q = behind * 3
  let best = REACH * REACH
  let found = -1
  const lean = 2.5
  const [x, y, z] = [0, 1, 2].map((c) => path[p + c] + (path[q + c] - path[p + c]) * lean)
  for (let r = 0; r < beds.count; r++) {
    const d = (beds.positions[r * 3] - x) ** 2 + (beds.positions[r * 3 + 1] - y) ** 2 + (beds.positions[r * 3 + 2] - z) ** 2
    if (d < best) {
      best = d
      found = r
    }
  }
  return found
}

/** Curve from the scalp to point `at` of the path, which it meets in its direction. Returns the points written. */
function rise(beds: Roots, root: number, path: Float32Array, at: number, out: Float32Array): number {
  const next = Math.max(0, at - 1) * 3
  const end = at * 3
  let gap = 0
  for (let c = 0; c < 3; c++) gap += (path[end + c] - beds.positions[root * 3 + c]) ** 2
  gap = Math.sqrt(gap)
  const n = Math.max(3, Math.ceil(gap / STEP) + 1)
  let l = 0
  for (let c = 0; c < 3; c++) l += (path[next + c] - path[end + c]) ** 2
  l = Math.sqrt(l) || 1
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const [h0, h1, h2, h3] = [2 * t ** 3 - 3 * t * t + 1, t ** 3 - 2 * t * t + t, 3 * t * t - 2 * t ** 3, t ** 3 - t * t]
    for (let c = 0; c < 3; c++) out[i * 3 + c] = beds.positions[root * 3 + c] * h0 + beds.normals[root * 3 + c] * gap * 0.7 * h1 + path[end + c] * h2 + ((path[next + c] - path[end + c]) / l) * gap * h3
  }
  return n
}
