/** Which skin and which inner cloth lies hidden below a garment, and how thick the clothes on a body are. */
import { SKIN_VERTS, SKIRT_VERTS } from '@/body/BodyModel'
import { buildAdjacency, triangulate, type Adjacency } from '@/core/mesh'
import type { FittedGarment, RigMesh } from '@/avatar/types'
import { isCloth, type ClothMesh } from './cloth-mesh'
import type { Form, FormPlan } from './form'
import { clothNormals, weldVertices } from './tailor'

const CELL = 0.012

/** Triangles of a mesh by the cells they touch, as one flat list. */
interface CellGrid {
  lo: [number, number, number]
  size: [number, number, number]
  start: Uint32Array
  list: Uint32Array
  /** The last ray that tested each triangle. */
  tested: Uint32Array
  rays: number
}

/** The same cloth is looked up as cover, as relief and as an outer layer. Keyed by its positions. */
const grids = new WeakMap<Float32Array, { indices: Uint32Array; grid: CellGrid }>()

function gridOf(p: Float32Array, indices: Uint32Array): CellGrid {
  const known = grids.get(p)
  if (known?.indices === indices) return known.grid
  const lo: [number, number, number] = [Infinity, Infinity, Infinity]
  const size: [number, number, number] = [1, 1, 1]
  for (let c = 0; c < 3; c++) {
    let high = -Infinity
    for (let i = 0; i < indices.length; i++) {
      const x = p[indices[i] * 3 + c]
      if (x < lo[c]) lo[c] = x
      if (x > high) high = x
    }
    size[c] = Math.max(1, Math.floor((high - lo[c]) / CELL) + 1)
  }
  const start = new Uint32Array(size[0] * size[1] * size[2] + 1)
  let list = new Uint32Array(0)
  const cell = (v: number, c: number) => Math.min(size[c] - 1, Math.floor((p[v * 3 + c] - lo[c]) / CELL))
  // counts first, then fills
  for (const fill of [false, true]) {
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]]
      const x0 = Math.min(cell(a, 0), cell(b, 0), cell(c, 0)), x1 = Math.max(cell(a, 0), cell(b, 0), cell(c, 0))
      const y0 = Math.min(cell(a, 1), cell(b, 1), cell(c, 1)), y1 = Math.max(cell(a, 1), cell(b, 1), cell(c, 1))
      const z0 = Math.min(cell(a, 2), cell(b, 2), cell(c, 2)), z1 = Math.max(cell(a, 2), cell(b, 2), cell(c, 2))
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++)
          for (let z = z0; z <= z1; z++) {
            const at = (x * size[1] + y) * size[2] + z
            if (fill) list[--start[at]] = i
            else start[at]++
          }
    }
    if (!fill) {
      for (let i = 1; i < start.length; i++) start[i] += start[i - 1]
      list = new Uint32Array(start[start.length - 1])
    }
  }
  const grid: CellGrid = { lo, size, start, list, tested: new Uint32Array(indices.length / 3), rays: 0 }
  grids.set(p, { indices, grid })
  return grid
}

/**
 * Distance to the farthest cloth above each point along its normal, or -1 without any. The cloth is listed in
 * a grid of cells, which finds it without a second tree and copes with folds. With `any` the first hit counts,
 * with `nearest` the closest cloth instead of the farthest. `faces` receives the triangle that was hit.
 */
export function shelter(points: Float32Array, normals: Float32Array, positions: Float32Array, indices: Uint32Array, reach: number, below = 0.006, any = false, nearest = false, faces?: Int32Array): Float32Array {
  const n = points.length / 3
  const out = new Float32Array(n).fill(-1)
  if (!indices.length) return out
  const grid = gridOf(positions, indices)
  const { lo, size, start, list, tested } = grid
  const hi = size.map((s, c) => lo[c] + s * CELL)
  const step = CELL * 0.5
  for (let v = 0; v < n; v++) {
    const ox = points[v * 3], oy = points[v * 3 + 1], oz = points[v * 3 + 2]
    const dx = normals[v * 3], dy = normals[v * 3 + 1], dz = normals[v * 3 + 2]
    // most points are nowhere near the cloth
    if (ox + reach < lo[0] || oy + reach < lo[1] || oz + reach < lo[2] || ox - reach > hi[0] || oy - reach > hi[1] || oz - reach > hi[2]) continue
    const ray = ++grid.rays
    let far = -1
    let last = -1
    for (let d = -below; d <= reach; d += step) {
      const x = Math.floor((ox + dx * d - lo[0]) / CELL), y = Math.floor((oy + dy * d - lo[1]) / CELL), z = Math.floor((oz + dz * d - lo[2]) / CELL)
      if (x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2]) continue
      const at = (x * size[1] + y) * size[2] + z
      if (at === last) continue
      last = at
      for (let k = start[at]; k < start[at + 1]; k++) {
        const i = list[k]
        if (tested[i / 3] === ray) continue
        tested[i / 3] = ray
        const t = hit(positions, indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3, ox, oy, oz, dx, dy, dz)
        if (t <= -below || t > reach) continue
        if (far < 0 || (nearest ? t < far : t > far)) {
          far = Math.max(t, 0)
          if (faces) faces[v] = i
        }
      }
      if (far >= 0 && (any || (nearest && far <= d))) break
    }
    out[v] = far
  }
  return out
}

/** Distance along a ray to a triangle, or -9. */
function hit(p: Float32Array, a: number, b: number, c: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2]
  const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2]
  const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x
  const det = e1x * hx + e1y * hy + e1z * hz
  if (Math.abs(det) < 1e-14) return -9
  const sx = ox - p[a], sy = oy - p[a + 1], sz = oz - p[a + 2]
  const u = (sx * hx + sy * hy + sz * hz) / det
  if (u < -1e-4 || u > 1.0001) return -9
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
  const v = (dx * qx + dy * qy + dz * qz) / det
  if (v < -1e-4 || u + v > 1.0001) return -9
  return (e2x * qx + e2y * qy + e2z * qz) / det
}

const skinGraphs = new WeakMap<FormPlan, Adjacency>()
const skinGraph = (plan: FormPlan) => {
  let graph = skinGraphs.get(plan)
  if (!graph) skinGraphs.set(plan, (graph = buildAdjacency(triangulate(plan.quads), SKIN_VERTS)))
  return graph
}

/** Removes a border of `rings` neighbours from a mask. */
export function erode(mask: Uint8Array, graph: Adjacency, rings: number): Uint8Array {
  let now = mask
  for (let r = 0; r < rings; r++) {
    const next = now.slice()
    for (let v = 0; v < mask.length; v++) {
      if (!now[v]) continue
      for (let k = graph.start[v]; k < graph.start[v + 1]; k++)
        if (!now[graph.list[k]]) {
          next[v] = 0
          break
        }
    }
    now = next
  }
  return now
}

/**
 * Skin that a garment covers closely. A border of a few vertices stays visible around every opening, so that
 * nobody looks into an empty sleeve or trouser leg.
 */
export function hiddenSkin(form: Form, meshes: readonly { positions: Float32Array; indices: Uint32Array }[], reach = 0.045, rings = 2, poke = 0): Uint8Array {
  const { under } = form.plan
  const points = new Float32Array(SKIN_VERTS * 3)
  const normals = new Float32Array(SKIN_VERTS * 3)
  for (let v = 0; v < SKIN_VERTS; v++)
    for (let c = 0; c < 3; c++) {
      points[v * 3 + c] = form.base[v * 3 + c]
      normals[v * 3 + c] = form.restNormals[under[v] * 3 + c]
    }
  const covered = new Uint8Array(SKIN_VERTS)
  const back = poke ? normals.map((x) => -x) : null
  for (const { positions, indices } of meshes) {
    const above = shelter(points, normals, positions, indices, reach, 0.006, true)
    const under = back && shelter(points, back, positions, indices, poke, 0.006, true)
    for (let v = 0; v < SKIN_VERTS; v++) if (above[v] >= 0 || (under && under[v] >= 0)) covered[v] = 1
  }
  return withoutPits(erode(covered, skinGraph(form.plan), rings), points, meshes, poke > 0 ? form.rig.joints.pelvis[1] : Infinity)
}

/**
 * Hides the skin deep inside a garment, as in the armpit of a loose coat, from which no cloth is near. A raised arm pushes
 * it through the cloth. Below the height `from` nothing changes: torn trousers are meant to show knees.
 */
function withoutPits(hidden: Uint8Array, points: Float32Array, meshes: readonly { positions: Float32Array; indices: Uint32Array }[], from: number): Uint8Array {
  const open: number[] = []
  if (from < Infinity) hidden.forEach((yes, v) => !yes && points[v * 3 + 1] > from && open.push(v))
  const around = shutIn(Float32Array.from(open.flatMap((v) => [points[v * 3], points[v * 3 + 1], points[v * 3 + 2]])), meshes)
  open.forEach((v, i) => around[i] > INSIDE && (hidden[v] = 1))
  return hidden
}

/** Thickness of a garment above each form vertex, for the clothes worn over it. Cloth that hangs free does not count. */
export function reliefOf(form: Form, garment: FittedGarment, reach = 0.04): Float32Array {
  const out = new Float32Array(form.plan.source.length)
  for (const part of garment.parts) {
    const far = shelter(form.rest, form.restNormals, part.mesh.positions, part.mesh.indices, reach)
    for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], far[i])
  }
  // seams and buttons spread to their surroundings, so that the next layer lies over them without spikes
  const { start, list } = form.neighbours
  const { rest: p, restNormals: n } = form
  for (let round = 0; round < 2; round++) {
    const before = out.slice()
    for (let v = 0; v < out.length; v++)
      for (let k = start[v]; k < start[v + 1]; k++) {
        const [j, r] = [list[k] * 3, before[list[k]]]
        if (r * 0.85 <= out[v]) continue
        // height of the neighbour's cloth above this place. Cloth across a hollow adds nothing beside it
        const h = (p[j] + n[j] * r - p[v * 3]) * n[v * 3] + (p[j + 1] + n[j + 1] * r - p[v * 3 + 1]) * n[v * 3 + 1] + (p[j + 2] + n[j + 2] * r - p[v * 3 + 2]) * n[v * 3 + 2]
        out[v] = Math.max(out[v], Math.min(r * 0.85, h))
      }
  }
  form.blur(out, 3)
  for (let v = 0; v < out.length; v++) out[v] = out[v] > 0.0005 ? out[v] + 0.0025 : 0
  return out
}

const sum = new Map<number, number>()

/** Moves the skin weights of a vertex towards those of a triangle of another mesh. */
function borrow(bones: Uint16Array, weights: Float32Array, v: number, from: RigMesh, face: number, share: number): void {
  sum.clear()
  for (let k = 0; k < 4; k++) if (weights[v * 4 + k]) sum.set(bones[v * 4 + k], (sum.get(bones[v * 4 + k]) ?? 0) + weights[v * 4 + k] * (1 - share))
  for (let c = 0; c < 3; c++) {
    const o = from.indices[face + c] * 4
    for (let k = 0; k < 4; k++) if (from.weights[o + k]) sum.set(from.bones[o + k], (sum.get(from.bones[o + k]) ?? 0) + (from.weights[o + k] * share) / 3)
  }
  const top = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4)
  const total = top.reduce((s, [, w]) => s + w, 0) || 1
  for (let k = 0; k < 4; k++) {
    bones[v * 4 + k] = top[k]?.[0] ?? 0
    weights[v * 4 + k] = (top[k]?.[1] ?? 0) / total
  }
}

/** Vertices of pressed cloth with an outer garment between them and the open air. */
const roofed = new WeakMap<object, Uint8Array>()

/** Space between two layers of cloth, in metres. */
const APART = 0.004
/** Room inside hanging cloth into which the layers above may press it, in metres. */
const SWING = 0.03

const spans = (id: number) => id >= SKIRT_VERTS[0] && id < SKIRT_VERTS[1]
/** Whether cloth is bound to the surface that spans the legs, and not to the body. */
const hangs = ({ bindIds }: ClothMesh, v: number) => spans(bindIds[v]) || spans(bindIds[v + 1]) || spans(bindIds[v + 2])

/** The faces of a garment without those that span the legs. A raised thigh lifts these, and shows what is worn below them. */
function withoutHanging(mesh: RigMesh): Uint32Array {
  if (!isCloth(mesh) || !mesh.bindIds.some(spans)) return mesh.indices
  const { indices } = mesh
  return indices.filter((_, i) => {
    const face = i - (i % 3)
    return !hangs(mesh, indices[face] * 3) && !hangs(mesh, indices[face + 1] * 3) && !hangs(mesh, indices[face + 2] * 3)
  })
}

/** Depth of the middle of all hanging cloth. */
function middleOf(meshes: ClothMesh[]): number {
  let [low, high] = [Infinity, -Infinity]
  for (const m of meshes)
    for (let v = 0; v < m.positions.length; v += 3) {
      if (!hangs(m, v)) continue
      low = Math.min(low, m.positions[v + 2])
      high = Math.max(high, m.positions[v + 2])
    }
  return low < high ? (low + high) / 2 : 0
}

/** Room between the skin and pressed cloth that nothing covers, in metres. */
const IN_SIGHT = 0.006

/**
 * Presses loose cloth in below the garments worn over it, as a jacket does with a wide T-shirt. Cloth beside
 * the outer garment eases back to its own shape over a few centimetres. `body` are the triangles of the skin.
 */
export function press(inner: FittedGarment, outer: readonly FittedGarment[], base: Float32Array, body: Uint32Array | null = null): FittedGarment {
  if (!outer.length || inner.slot === 'shoes') return inner
  const meshes = inner.parts.map((p) => p.mesh).filter(isCloth)
  if (meshes.length !== inner.parts.length) return inner
  const total = meshes.reduce((n, m) => n + m.positions.length, 0)
  const positions = new Float32Array(total)
  const skin = new Float32Array(total)
  const away = new Float32Array(total)
  const gap = new Float32Array(total / 3)
  const indices = new Uint32Array(meshes.reduce((n, m) => n + m.indices.length, 0))
  const centre = middleOf(meshes)
  let [from, corner] = [0, 0]
  for (const m of meshes) {
    positions.set(m.positions, from)
    for (let i = 0; i < m.indices.length; i++) indices[corner++] = m.indices[i] + from / 3
    for (let v = 0; v < m.positions.length; v += 3) {
      const o = from + v
      for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) skin[o + c] += m.bindWeights[v + k] * base[m.bindIds[v + k] * 3 + c]
      let [x, y, z] = [positions[o] - skin[o], positions[o + 1] - skin[o + 1], positions[o + 2] - skin[o + 2]]
      let l = Math.sqrt(x * x + y * y + z * z)
      if (hangs(m, v)) {
        // the surface to which it is bound may lie outside of it, so here the way out is the one away from the middle of the body
        const [px, pz] = [positions[o], positions[o + 2] - centre]
        const far = Math.max(1e-6, Math.sqrt(px * px + pz * pz))
        l = Math.max(SWING, (x * px + z * pz) / far)
        ;[x, y, z] = [(px / far) * l, 0, (pz / far) * l]
        skin[o] = positions[o] - x
        skin[o + 1] = positions[o + 1]
        skin[o + 2] = positions[o + 2] - z
      }
      gap[o / 3] = l
      if (l < 0.002) continue
      away[o] = x / l
      away[o + 1] = y / l
      away[o + 2] = z / l
    }
    from += m.positions.length
  }
  // hanging cloth has as much room below it as there is up to the legs
  if (body && meshes.some((m) => m.bindIds.some(spans))) {
    const room = shelter(positions, away.map((x) => -x), base, body, 0.14, 0, false, true)
    let at = 0
    for (const m of meshes) {
      for (let v = 0; v < m.positions.length; v += 3) {
        const i = (at + v) / 3
        if (!hangs(m, v) || room[i] < 0 || room[i] >= gap[i]) continue
        for (let c = 0; c < 3; c++) skin[at + v + c] = positions[at + v + c] - away[at + v + c] * room[i]
        gap[i] = room[i]
      }
      at += m.positions.length
    }
  }
  const weld = weldVertices(positions, 1e-5)
  const move = new Float32Array(weld.count)
  /** The outer cloth right above each welded point: its mesh and triangle. */
  const above: ({ mesh: RigMesh; face: number; at: number } | undefined)[] = new Array(weld.count)
  const roof = new Uint8Array(gap.length)
  const own = meshes.some((m) => m.bindIds.some(spans))
  let any = false
  for (const g of outer) for (const { mesh } of g.parts) {
    const faces = new Int32Array(gap.length)
    const over = shelter(skin, away, mesh.positions, mesh.indices, 0.14, 0, false, true, faces)
    // trousers under a coat go on bending with the leg, and stay whole there
    const parts = isCloth(mesh) && !own ? mesh : null
    for (let v = 0; v < over.length; v++) {
      if (over[v] < 0 || gap[v] < 0.002) continue
      const id = weld.id[v]
      const swings = parts !== null && [0, 1, 2].some((k) => hangs(parts, mesh.indices[faces[v] + k] * 3))
      if (!swings) roof[v] = 1
      // cloth of another limb can cross the line of sight, for example the trunk beside a sleeve
      const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[faces[v] + k] * 3)
      const facing = [0, 1, 2].reduce((s, k) => s + (mesh.normals[a + k] + mesh.normals[b + k] + mesh.normals[c + k]) * away[v * 3 + k], 0)
      if (Math.abs(facing) < 1.2 || over[v] > gap[v] + 0.03) continue
      if (!swings && (!above[id] || above[id].at > over[v])) above[id] = { mesh, face: faces[v], at: over[v] }
      any = true
      // some space always remains above the skin
      move[id] = Math.max(move[id], gap[v] - Math.max(0.0018, over[v] - APART))
    }
  }
  if (!any && !roof.includes(1)) return inner
  // the press fades by a third of the way along the cloth, a slope that cloth can take
  const n = weld.count
  const edge = (a: number, b: number) => {
    const [i, j] = [weld.first[a] * 3, weld.first[b] * 3]
    return Math.sqrt((positions[i] - positions[j]) ** 2 + (positions[i + 1] - positions[j + 1]) ** 2 + (positions[i + 2] - positions[j + 2]) ** 2)
  }
  for (let round = 0; round < 40; round++) {
    let changed = false
    const back = round % 2 === 1
    for (let k = 0; k < indices.length; k += 3) {
      const i = back ? indices.length - 3 - k : k
      for (let e = 0; e < 3; e++) {
        const [a, b] = [weld.id[indices[i + e]], weld.id[indices[i + ((e + 1) % 3)]]]
        const low = Math.max(move[a], move[b]) - edge(a, b) * 0.36
        if (move[a] < low - 1e-5) move[a] = low
        else if (move[b] < low - 1e-5) move[b] = low
        else continue
        changed = true
      }
    }
    if (!changed) break
  }
  const count = new Float32Array(n)
  const added = new Float32Array(n)
  for (let round = 0; round < 3; round++) {
    count.fill(1)
    added.set(move)
    for (let i = 0; i < indices.length; i++) {
      const [a, b] = [weld.id[indices[i]], weld.id[indices[i - (i % 3) + ((i + 1) % 3)]]]
      added[a] += move[b]
      count[a]++
    }
    for (let v = 0; v < n; v++) move[v] = Math.max(move[v] * 0.8, added[v] / count[v])
  }
  for (let v = 0; v < weld.id.length; v++) {
    // next to the edge of the outer cloth the skin below may be drawn, and has to stay below
    const keep = roof[v] ? 0.0014 : Math.min(IN_SIGHT, gap[v])
    const d = Math.min(move[weld.id[v]], Math.max(0, gap[v] - keep))
    if (d > 0) for (let c = 0; c < 3; c++) positions[v * 3 + c] -= away[v * 3 + c] * d
  }
  const normals = clothNormals(positions, indices)
  // hidden cloth bends exactly like the cloth above it, so that no pose brings it out; in sight it keeps its own ways
  const depth = Float32Array.from(above, (hit) => (hit ? 1 : 0))
  for (let round = 0; round < 40; round++) {
    let changed = false
    const back = round % 2 === 1
    for (let k = 0; k < indices.length; k++) {
      const i = back ? indices.length - 1 - k : k
      const [a, b] = [weld.id[indices[i]], weld.id[indices[i - (i % 3) + ((i + 1) % 3)]]]
      const most = Math.min(depth[a], depth[b]) + edge(a, b)
      if (depth[a] > most) depth[a] = most
      else if (depth[b] > most) depth[b] = most
      else continue
      changed = true
    }
    if (!changed) break
  }
  from = 0
  return {
    ...inner,
    parts: inner.parts.map((part) => {
      const size = part.mesh.positions.length
      const [bones, weights] = [part.mesh.bones.slice(), part.mesh.weights.slice()]
      for (let v = 0; v < size / 3; v++) {
        const id = weld.id[v + from / 3]
        const hit = above[id]
        const share = Math.min(1, Math.max(0, (depth[id] - 0.006) / 0.03))
        if (hit && share > 0) borrow(bones, weights, v, hit.mesh, hit.face, share)
      }
      const mesh = { ...part.mesh, bones, weights, positions: positions.slice(from, from + size), normals: normals.slice(from, from + size) }
      roofed.set(mesh, roof.slice(from / 3, (from + size) / 3))
      from += size
      return { ...part, mesh }
    }),
  }
}

const SMALL = new Set(['laces', 'metal', 'thread'])

/** Height above which full-length trousers surely hide what is inside them, or Infinity. */
function hemOf(outer: readonly FittedGarment[]): number {
  let low = Infinity
  for (const g of outer) if (g.covers.bottom) for (const { mesh } of g.parts) for (let i = 1; i < mesh.positions.length; i += 3) low = Math.min(low, mesh.positions[i])
  return low < 0.3 ? low + 0.045 : Infinity
}

/** The border that is left of cloth on the body and of hanging cloth, which moves in its own way below an open coat, in metres. */
const BORDER = 0.014
const SWAYS = 0.03

/** Directions in which the surroundings of a scrap are searched for outer cloth, evenly spread, and how far, in metres. */
const WAYS = Array.from({ length: 26 }, (_, i) => {
  const y = 1 - (2 * i + 1) / 26
  const r = Math.sqrt(1 - y * y)
  return [r * Math.cos(i * 2.399963), y, r * Math.sin(i * 2.399963)]
})
const ROOM = 0.35
/** Share of these directions in which the outer cloth lies around a scrap. Of cuffs and collars that show it is at most 0.78, in an armpit at least 0.84. */
const ENCLOSED = 0.81
/** The same for a single place on the skin. At the edge of a cuff or a collar about two thirds have cloth. */
const INSIDE = 0.74
/** Places of a scrap that are looked at, all islands of a mesh together and each one at least and at most. */
const LOOKS = [1500, 4, 24]

/** Share of the directions around each point in which cloth is near. */
function shutIn(points: Float32Array, cloth: readonly { positions: Float32Array; indices: Uint32Array }[]): Float32Array {
  const share = new Float32Array(points.length / 3)
  for (const way of WAYS) {
    const all = Float32Array.from(points, (_, i) => way[i % 3])
    const found = new Uint8Array(share.length)
    for (const { positions, indices } of cloth) shelter(points, all, positions, indices, ROOM, 0, true).forEach((d, i) => d >= 0 && (found[i] = 1))
    found.forEach((yes, i) => (share[i] += yes / WAYS.length))
  }
  return share
}

/** Which of several groups of places lie deep inside the given cloth, with it on nearly all sides. */
function enclosed(groups: readonly number[][], positions: ArrayLike<number>, cloth: readonly { positions: Float32Array; indices: Uint32Array }[]): number[] {
  if (!groups.length) return []
  const looks = Math.min(LOOKS[2], Math.max(LOOKS[1], Math.floor(LOOKS[0] / groups.length)))
  const points = new Float32Array(groups.length * looks * 3)
  groups.forEach((places, n) => {
    for (let k = 0; k < looks; k++) {
      const v = places[Math.floor((k * places.length) / looks)] * 3
      for (let c = 0; c < 3; c++) points[(n * looks + k) * 3 + c] = positions[v + c]
    }
  })
  const around = shutIn(points, cloth)
  return groups.flatMap((_, n) => (around.subarray(n * looks, (n + 1) * looks).reduce((a, x) => a + x, 0) > ENCLOSED * looks ? [n] : []))
}

/**
 * Leaves out the islands that trimming has left deep inside the outer cloth, as in an armpit, where no cloth lies right above them.
 * A raised arm would bring them out.
 */
function withoutScraps(kept: number[], cut: Uint8Array, positions: Float32Array, outer: readonly RigMesh[]): number[] {
  const weld = weldVertices(positions, 1e-5)
  const root = Uint32Array.from({ length: weld.count }, (_, i) => i)
  const find = (a: number) => {
    while (root[a] !== a) a = root[a] = root[root[a]]
    return a
  }
  for (let i = 0; i < kept.length; i++) root[find(weld.id[kept[i]])] = find(weld.id[kept[i - (i % 3)]])
  const islands = new Map<number, { places: number[]; cut: boolean }>()
  for (const v of kept) {
    const at = find(weld.id[v])
    let island = islands.get(at)
    if (!island) islands.set(at, (island = { places: [], cut: false }))
    island.places.push(v)
    if (cut[v]) island.cut = true
  }
  // a button that lies in sight was an island from the start
  const list = [...islands].filter(([, island]) => island.cut)
  const gone = new Set(enclosed(list.map(([, { places }]) => places), positions, outer).map((n) => list[n][0]))
  if (!gone.size) return kept
  const left: number[] = []
  for (let i = 0; i < kept.length; i += 3) if (!gone.has(find(weld.id[kept[i]]))) left.push(kept[i], kept[i + 1], kept[i + 2])
  return left
}

/**
 * Removes inner cloth that lies under an outer garment, except for a border along the edges of the outer one.
 * Buttons and folds below a closed jacket would otherwise poke through it in some pose.
 */
export function trimCovered(inner: FittedGarment, outer: readonly FittedGarment[], reach = 0.05): FittedGarment {
  if (!outer.length) return inner
  const swings = inner.parts.some(({ mesh }) => isCloth(mesh) && mesh.bindIds.some(spans))
  const border = swings ? SWAYS : BORDER
  const roofs = outer.map((g) => g.parts.map(({ mesh }) => (swings ? mesh.indices : withoutHanging(mesh))))
  const hem = inner.slot === 'shoes' || inner.slot === 'socks' ? hemOf(outer) : Infinity
  const parts = inner.parts.map((part) => {
    const { positions, normals, indices } = part.mesh
    const n = positions.length / 3
    const under = roofed.get(part.mesh)?.slice() ?? new Uint8Array(n)
    for (const [i, g] of outer.entries()) for (const [k, o] of g.parts.entries()) {
      if (!roofs[i][k].length) continue
      const far = shelter(positions, normals, o.mesh.positions, roofs[i][k], reach, inner.slot === 'shoes' ? 0.05 : 0.016, true)
      for (let v = 0; v < n; v++) if (far[v] >= 0) under[v] = 1
      if (g.slot === 'shoes') shelter(positions, normals.map((x) => -x), o.mesh.positions, o.mesh.indices, 0.03, 0.006, true).forEach((d, v) => (under[v] |= d >= 0 ? 1 : 0))
    }
    // laces and loops stand off the shoe in all directions: whatever is above a trouser hem goes
    if (hem < Infinity) for (let v = 0; v < n; v++) if (positions[v * 3 + 1] > hem - (SMALL.has(part.id) ? 0.06 : 0)) under[v] = 1
    return { part, under, indices, positions }
  })
  // cloth in sight and all around it, as a set of cells the size of the border
  const seen = new Set<number>()
  const cell = (x: number, y: number, z: number) => (Math.floor(x / border) + 512) * 1048576 + (Math.floor(y / border) + 256) * 1024 + Math.floor(z / border) + 512
  for (const { under, positions: p } of parts) for (let v = 0; v < under.length; v++) if (!under[v]) seen.add(cell(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]))
  const close = new Set<number>()
  for (const at of seen) for (let x = -1048576; x <= 1048576; x += 1048576) for (let y = -1024; y <= 1024; y += 1024) for (let z = -1; z <= 1; z++) close.add(at + x + y + z)
  return {
    ...inner,
    parts: parts.flatMap(({ part, under, indices, positions: p }) => {
      const gone = under.map((u, v) => (u && !close.has(cell(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])) ? 1 : 0))
      let kept: number[] = []
      const cut = new Uint8Array(under.length)
      for (let i = 0; i < indices.length; i += 3) {
        const three = [indices[i], indices[i + 1], indices[i + 2]]
        if (three.every((v) => gone[v])) for (const v of three) cut[v] = 1
        else kept.push(...three)
      }
      if (inner.slot !== 'shoes' && inner.slot !== 'socks' && kept.length < indices.length) kept = withoutScraps(kept, cut, p, outer.flatMap((g) => g.parts.map(({ mesh }) => mesh)))
      if (!kept.length) return []
      return [{ ...part, mesh: { ...part.mesh, indices: Uint32Array.from(kept) } }]
    }),
  }
}
