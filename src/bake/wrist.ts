/** Watches and bracelets of the photo, as things that can be worn and taken off. */
import type { ScanGarment } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { SIDES, type Joints, type Side } from '@/body/skeleton'
import { clamp, lerp } from '@/core/linalg'
import { vertexNormals } from '@/core/mesh'
import { unit } from '@/core/vec'
import { findBands, strangeness, type Band } from './wristFind'
import { drawRings, ringPicture } from './wristPaint'
import { ringOf, type Ring } from './wristRing'
import { onlyCloth, seenOn, type Seen } from './wristShown'
import { AROUND, CELL, outwards, ROWS, tubeOf, type Tube } from './wristTube'
import type { Shot } from './shot'

const MM = 0.001
/** Corners of the mesh around the arm. */
const CORNERS = 96
/** Shares of the height of a ring at which its outside has corners. */
const OUTSIDE = [0, 0.03, 0.12, 0.3, 0.5, 0.7, 0.88, 0.97, 1]
/** One cut through a ring: its outside, and its inside back again. */
const LOOP = [...OUTSIDE.map((v) => ({ v, out: true })), { v: 0.97, out: false }, { v: 0.5, out: false }, { v: 0.03, out: false }]
/** Between skin and ring. */
const LOOSE = 0.6 * MM
/** How far the case of a watch stands out, and the most that straps and beads do. */
const CASE = 7 * MM
const DEEP = 9 * MM
const STRAP = [1.6 * MM, 2.4 * MM]
const BEAD = [1.4 * MM, 4.5 * MM]
/** Most by which a ring gets wider along the arm. */
const FLARE = 0.22
const WIDER = 1.3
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
    const seen = seenOn(tube, shot, light, points, triangles)
    const garment = wearOn(side, tube, seen, rest, model, (band) => onlyCloth(seen, band, shot))
    return garment ? [garment] : []
  })
}

/** What the photo shows on one wrist, or null when it is bare. `strays` tells the bands that are not worn. */
export function wearOn(side: Side, tube: Tube, seen: Seen, rest: ArrayLike<number>, model: WristBake['model'], strays = (_: Band) => false): ScanGarment | null {
  const at = (x: number, y: number) => seen.seen[Math.min(ROWS - 1, Math.max(0, y)) * AROUND + x]
  const strange = strangeness(seen)
  const found = findBands(seen, strange).filter((band) => !strays(band)).flatMap((band) => {
    const ring = ringOf(band, at)
    return ring ? [{ ring, picture: ringPicture(ring, seen, band.strange) }] : []
  })
  if (!found.length) return null
  const [rings, pictures] = [found.map((f) => f.ring), found.map((f) => f.picture)]
  const { maps, tops, height } = drawRings(pictures, rings)
  const mesh: Mesh = { positions: [], cells: [], uvs: [], indices: [] }
  rings.forEach((ring, k) => sweep(ring, tube, mesh, (v) => 1 - (tops[k] + 0.5 + v * (pictures[k].height - 1)) / height))

  const normals = normalsOf(mesh)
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
  // a stiff thing with a shape of its own, as glasses are, that no cloth pushes away from the skin. There is no lens in it, only a point
  const from = mesh.indices.length
  mesh.indices.push(0, 0, 0)
  const watch = rings.some((ring) => ring.dial.some((v) => v > 0))
  return {
    id: `photo:wrist-${side}`, label: watch ? 'Watch' : rings.length > 1 ? 'Bracelets' : 'Bracelet', slot: 'accessory', layer: 45,
    bindIds, bindWeights, offsets, uvs: Float32Array.from(mesh.uvs), indices: Uint32Array.from(mesh.indices), bones, weights,
    maps: { color: maps.color, normal: null, extra: maps.extra, light: maps.light }, roughness: 0.5,
    glass: { from, normals, opacity: 0.04, metal: false },
  }
}

function normalsOf({ positions, indices }: Mesh): Float32Array {
  const out = vertexNormals(Float32Array.from(positions), indices)
  // the first and the last corners of a ring are at the same place
  const m = LOOP.length
  for (let first = 0; first < out.length / 3; first += m * (CORNERS + 1))
    for (let j = 0; j < m; j++) {
      const [a, b] = [(first + j) * 3, (first + CORNERS * m + j) * 3]
      const n = unit([out[a] + out[b], out[a + 1] + out[b + 1], out[a + 2] + out[b + 2]])
      out.set(n, a)
      out.set(n, b)
    }
  return out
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
    // a strap does not open like a trumpet where the ball of the thumb begins
    const flare = FLARE * (b - a) * CELL
    const slope = clamp((n * syr - sy * sr) / Math.max(1e-6, n * syy - sy * sy), -flare, flare)
    const base = (sr - slope * sy) / n
    let lift = 0
    for (let y = a; y <= b; y++) lift = Math.max(lift, Math.min(4 * MM, radius[y * AROUND + x] - base - (slope * (y - a)) / Math.max(1, b - a)))
    upper[x] = base + lift
    lower[x] = base + slope + lift
  }
  for (const edge of [upper, lower]) {
    keepRound(edge)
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

/** No ring goes around the thumb: none of it is farther from the middle of the ring than `WIDER` times the usual distance. The bone is not in that middle. */
function keepRound(edge: Float32Array): void {
  const way = (x: number) => [Math.cos((x / AROUND) * 2 * Math.PI), Math.sin((x / AROUND) * 2 * Math.PI)]
  let [cx, cy, all] = [0, 0, 0]
  // by area, so that it does not matter how the columns are spread
  edge.forEach((r, x) => {
    const w = r * r
    cx += (w * r * way(x)[0] * 2) / 3
    cy += (w * r * way(x)[1] * 2) / 3
    all += w
  })
  if (!all) return
  cx /= all
  cy /= all
  const far = Array.from(edge, (r, x) => (r ? { d: Math.hypot(r * way(x)[0] - cx, r * way(x)[1] - cy), w: r } : null)).filter((v) => v !== null).sort((a, b) => a.d - b.d)
  let left = far.reduce((sum, v) => sum + v.w, 0) / 2
  const most = WIDER * (far.find((v) => (left -= v.w) <= 0) ?? far[far.length - 1]).d
  for (let x = 0; x < AROUND; x++) {
    const [a, b] = way(x)
    const along = a * cx + b * cy
    const inside = most * most - cx * cx - cy * cy + along * along
    if (inside > 0 && along + Math.sqrt(inside) > 0) edge[x] = Math.min(edge[x], along + Math.sqrt(inside))
  }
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
  const first = mesh.cells.length
  // the glass of a watch is flat
  let [c, s, middle, all] = [0, 0, 0, 0]
  ring.dial.forEach((w, x) => {
    c += w * Math.cos((x / AROUND) * 2 * Math.PI)
    s += w * Math.sin((x / AROUND) * 2 * Math.PI)
  })
  const centre = Math.atan2(s, c)
  const turn = (x: number) => Math.cos((x / AROUND) * 2 * Math.PI - centre)
  ring.dial.forEach((w, x) => {
    if (w < 0.5 || turn(x) < 0.97) return
    middle += (upper[x] + lower[x]) / 2
    all++
  })
  const flat = all ? middle / all + CASE : 0
  for (let i = 0; i <= CORNERS; i++) {
    const x = ((i % CORNERS) * AROUND) / CORNERS
    const away = outwards(axis, x)
    const dial = ring.dial[x]
    const [a, b] = [ring.top[x], ring.bottom[x]]
    for (const { v, out } of LOOP) {
      const y = lerp(a, b, v)
      const side = Math.abs(2 * v - 1)
      const shape = (power: number) => Math.max(0, 1 - side ** power) ** (1 / power)
      const under = lerp(upper[x], lower[x], v) + LOOSE
      const plate = dial > 0 ? clamp(flat / Math.max(0.5, turn(x)) - under, 0.6 * CASE, DEEP) : 0
      const far = under + (out ? lerp(thick * shape(round), plate * shape(9), dial) : 0)
      for (let c = 0; c < 3; c++) mesh.positions.push(from[c] + axis[c] * y * CELL + away[c] * far)
      mesh.cells.push(cellBelow(radius, x, y))
      mesh.uvs.push(i / CORNERS, row(v))
    }
  }
  const m = LOOP.length
  for (let i = 0; i < CORNERS; i++)
    for (let j = 0; j < m; j++) {
      const [p, q] = [first + i * m, first + (i + 1) * m]
      const k = (j + 1) % m
      mesh.indices.push(p + j, q + k, p + k, p + j, q + j, q + k)
    }
}

/** The cell at a place on the tube, or the nearest one along the arm that has skin. */
function cellBelow(radius: Float32Array, x: number, y: number): number {
  const start = clamp(Math.round(y), 0, ROWS - 1)
  for (let q = 0; q < ROWS; q++)
    for (const j of [start - q, start + q]) if (j >= 0 && j < ROWS && radius[j * AROUND + x] > 0) return j * AROUND + x
  return start * AROUND + x
}
