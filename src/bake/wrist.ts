/** Watches and bracelets of the photo, as things that can be worn and taken off. */
import type { ScanGarment } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { SIDES, type Joints, type Side } from '@/body/skeleton'
import { clamp, lerp } from '@/core/linalg'
import { findBands, strangeness } from './wristFind'
import { drawRings, ringPicture } from './wristPaint'
import { ringOf, type Ring } from './wristRing'
import { seenOn, type Seen } from './wristShown'
import { AROUND, CELL, outwards, ROWS, tubeOf, type Tube } from './wristTube'
import type { Shot } from './shot'

const MM = 0.001
/** Corners of the mesh around the arm. */
const CORNERS = 96
/** Shares of the height of a ring at which its outside has corners. */
const OUTSIDE = [0, 0.03, 0.12, 0.3, 0.5, 0.7, 0.88, 0.97, 1]
/** Between skin and ring. */
const LOOSE = 0.5 * MM
/** How far the case of a watch stands out, and the most that straps and beads do. */
const CASE = 8.5 * MM
const STRAP = [1.6 * MM, 2.4 * MM]
const BEAD = [1.4 * MM, 4.5 * MM]
/** Rings up to this height are cords and beads, higher ones are straps. */
const SLIM = 8 * MM

export interface WristBake {
  model: Pick<BodyModel, 'skinBones' | 'skinWeights'>
  joints: Joints
  /** Base vertices at rest, and the skin in camera space. */
  rest: ArrayLike<number>
  points: Float32Array
  triangles: ArrayLike<number>
  shot: Shot
  light: ArrayLike<number>
}

export function bakeWrists(input: WristBake): ScanGarment[] {
  const { model, joints, rest, points, triangles, shot, light } = input
  return SIDES.flatMap((side) => {
    const tube = tubeOf(model, rest, triangles, joints, side)
    const garment = wearOn(side, tube, seenOn(tube, shot, light, points, triangles), rest, model)
    return garment ? [garment] : []
  })
}

/** What the photo shows on one wrist, or null when it is bare. */
export function wearOn(side: Side, tube: Tube, seen: Seen, rest: ArrayLike<number>, model: WristBake['model']): ScanGarment | null {
  const at = (x: number, y: number) => seen.seen[Math.min(ROWS - 1, Math.max(0, y)) * AROUND + x]
  const strange = strangeness(seen)
  const rings = findBands(seen, strange).flatMap((band) => ringOf(band, at) ?? [])
  if (!rings.length) return null
  const pictures = rings.map((ring) => ringPicture(ring, seen, strange))
  const { maps, tops, height } = drawRings(pictures, rings)
  const mesh: Mesh = { positions: [], cells: [], uvs: [], indices: [] }
  rings.forEach((ring, k) => sweep(ring, tube, mesh, (v) => 1 - (tops[k] + 0.5 + v * (pictures[k].height - 1)) / height))

  const n = mesh.cells.length
  const [bindIds, bindWeights, offsets] = [new Uint16Array(n * 3), new Float32Array(n * 3), Float32Array.from(mesh.positions)]
  const [bones, weights] = [new Uint16Array(n * 4), new Float32Array(n * 4)]
  mesh.cells.forEach((cell, v) => {
    const share = new Map<number, number>()
    for (let k = 0; k < 3; k++) {
      const [id, w] = [tube.ids[cell * 3 + k], tube.shares[cell * 3 + k]]
      bindIds[v * 3 + k] = id
      bindWeights[v * 3 + k] = w
      for (let c = 0; c < 3; c++) offsets[v * 3 + c] -= w * rest[id * 3 + c]
      // moves as the skin below it does
      for (let j = 0; j < 4; j++) share.set(model.skinBones[id * 4 + j], (share.get(model.skinBones[id * 4 + j]) ?? 0) + w * model.skinWeights[id * 4 + j])
    }
    const most = [...share].sort((a, b) => b[1] - a[1]).slice(0, 4)
    const sum = most.reduce((s, [, w]) => s + w, 0)
    most.forEach(([bone, w], j) => {
      bones[v * 4 + j] = bone
      weights[v * 4 + j] = w / sum
    })
  })
  const watch = rings.some((ring) => ring.dial.some((v) => v > 0))
  return {
    id: `photo:wrist-${side}`, label: watch ? 'Watch' : rings.length > 1 ? 'Bracelets' : 'Bracelet', slot: 'accessory', layer: 45,
    bindIds, bindWeights, offsets, uvs: Float32Array.from(mesh.uvs), indices: Uint32Array.from(mesh.indices), bones, weights,
    maps: { color: maps.color, normal: null, extra: maps.extra, light: maps.light }, roughness: 0.5,
  }
}

interface Mesh {
  positions: number[]
  /** The cell of the tube below every corner. */
  cells: number[]
  uvs: number[]
  indices: number[]
}

/** Distance from the axis at the upper and the lower edge of a ring that lies on the arm without following its hollows. */
function lieOn({ top, bottom }: Ring, { radius }: Tube): [Float32Array, Float32Array] {
  const [upper, lower] = [new Float32Array(AROUND), new Float32Array(AROUND)]
  for (let x = 0; x < AROUND; x++) {
    const [a, b] = [Math.max(0, Math.floor(top[x])), Math.min(ROWS - 1, Math.ceil(bottom[x]))]
    let [n, sy, sr, syy, syr] = [0, 0, 0, 0, 0]
    for (let y = a; y <= b; y++) {
      const r = radius[y * AROUND + x]
      if (!r) continue
      const t = (y - a) / Math.max(1, b - a)
      n++
      sy += t
      sr += r
      syy += t * t
      syr += t * r
    }
    if (n < 3) continue
    const slope = (n * syr - sy * sr) / Math.max(1e-6, n * syy - sy * sy)
    const base = (sr - slope * sy) / n
    let lift = 0
    for (let y = a; y <= b; y++) lift = Math.max(lift, radius[y * AROUND + x] - base - (slope * (y - a)) / Math.max(1, b - a))
    upper[x] = base + lift
    lower[x] = base + slope + lift
  }
  for (const edge of [upper, lower]) {
    // holes of the tube take what lies beside them
    const before = Float32Array.from(edge, (v, x) => v || Math.max(...Array.from({ length: 40 }, (_, q) => edge[(x + q - 20 + AROUND) % AROUND])))
    for (let x = 0; x < AROUND; x++) {
      let sum = 0
      for (let q = -10; q <= 10; q++) sum += before[(x + q + AROUND) % AROUND]
      edge[x] = Math.max(sum / 21, before[x] - 0.4 * MM)
    }
  }
  return [upper, lower]
}

/** The ring as a closed mesh: its outside from the upper to the lower edge, and its inside back again. */
function sweep(ring: Ring, tube: Tube, mesh: Mesh, row: (v: number) => number): void {
  const [upper, lower] = lieOn(ring, tube)
  const { axis, from, radius } = tube
  const slim = ring.tall < SLIM
  const [low, high] = slim ? BEAD : STRAP
  const thick = clamp(ring.tall * (slim ? 0.7 : 0.2), low, high)
  // cords are round, straps have soft edges, and a case is a box
  const round = slim ? 2 : 4
  const loop = [...OUTSIDE.map((v) => ({ v, out: true })), { v: 0.97, out: false }, { v: 0.5, out: false }, { v: 0.03, out: false }]
  const first = mesh.cells.length
  for (let i = 0; i <= CORNERS; i++) {
    const x = ((i % CORNERS) * AROUND) / CORNERS
    const away = outwards(axis, x)
    const dial = ring.dial[x]
    const [a, b] = [ring.top[x], ring.bottom[x]]
    for (const { v, out } of loop) {
      const y = lerp(a, b, v)
      const side = Math.abs(2 * v - 1)
      const shape = (power: number) => Math.max(0, 1 - side ** power) ** (1 / power)
      const height = out ? lerp(thick * shape(round), CASE * shape(9), dial) : 0
      const far = lerp(upper[x], lower[x], v) + LOOSE + height
      for (let c = 0; c < 3; c++) mesh.positions.push(from[c] + axis[c] * y * CELL + away[c] * far)
      mesh.cells.push(cellBelow(radius, x, y))
      mesh.uvs.push(i / CORNERS, row(v))
    }
  }
  const m = loop.length
  for (let i = 0; i < CORNERS; i++)
    for (let j = 0; j < m; j++) {
      const [p, q] = [first + i * m, first + (i + 1) * m]
      const k = (j + 1) % m
      mesh.indices.push(p + j, p + k, q + k, p + j, q + k, q + j)
    }
}

/** The cell at a place on the tube, or the nearest one along the arm that has skin. */
function cellBelow(radius: Float32Array, x: number, y: number): number {
  const start = clamp(Math.round(y), 0, ROWS - 1)
  for (let q = 0; q < ROWS; q++)
    for (const j of [start - q, start + q]) if (j >= 0 && j < ROWS && radius[j * AROUND + x] > 0) return j * AROUND + x
  return start * AROUND + x
}
