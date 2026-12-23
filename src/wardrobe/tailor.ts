/**
 * Turns cloth cut around the dress form into a garment on the skeleton: skin weights, the step back from the
 * fitting pose to the rest pose, contact with the body, and shading normals that run across sewn edges.
 */
import { BONE, SKIN_BONE_COUNT } from '@/body/skeleton'
import type { Form, Surface } from './form'
import type { ContactTree } from './tree'

/** How a part follows the body: like skin, hanging from the hips, or as one stiff piece. */
export type Hang = 'skin' | 'skirt' | 'shoe' | 'hat'

/** Where each cloth vertex sits on the form: a triangle, two weights and the signed distance. */
export interface Contacts {
  face: Uint32Array
  u: Float32Array
  v: Float32Array
  gap: Float32Array
}

/** Vertices that share a place. Panels keep separate vertices along seams, but the cloth is one piece there. */
export interface Weld {
  id: Uint32Array
  count: number
  /** One vertex for each welded point. */
  first: Uint32Array
}

export function weldVertices(p: ArrayLike<number>, step = 1e-5): Weld {
  const n = p.length / 3
  const id = new Uint32Array(n)
  const first: number[] = []
  const size = 1 << Math.ceil(Math.log2(n * 2 + 2))
  const table = new Int32Array(size).fill(-1)
  const q = (i: number) => Math.round(p[i] / step)
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [q(i * 3), q(i * 3 + 1), q(i * 3 + 2)]
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1)
    for (;;) {
      const at = table[h]
      if (at < 0) {
        table[h] = first.length
        id[i] = first.length
        first.push(i)
        break
      }
      const o = first[at] * 3
      if (q(o) === x && q(o + 1) === y && q(o + 2) === z) {
        id[i] = at
        break
      }
      h = (h + 1) & (size - 1)
    }
  }
  return { id, count: first.length, first: Uint32Array.from(first) }
}

/**
 * Neighbours over welded points as a compressed list. Built with counting only, garments have 100 000 vertices.
 * Each triangle lists its edges in one direction; the triangle next to it adds the other.
 */
function graph(indices: ArrayLike<number>, weld: Weld): { start: Uint32Array; list: Uint32Array } {
  const start = new Uint32Array(weld.count + 1)
  for (let i = 0; i < indices.length; i++) start[weld.id[indices[i]] + 1]++
  for (let i = 0; i < weld.count; i++) start[i + 1] += start[i]
  const fill = start.slice()
  const list = new Uint32Array(start[weld.count])
  for (let i = 0; i < indices.length; i += 3)
    for (let e = 0; e < 3; e++) list[fill[weld.id[indices[i + e]]]++] = weld.id[indices[i + ((e + 1) % 3)]]
  return { start, list }
}

const facesAround = new WeakMap<Uint32Array, { start: Uint32Array; list: Uint32Array }>()

/** Triangles at each vertex of a surface. The form keeps one triangle list for all bodies and poses. */
function fans(triangles: Uint32Array): { start: Uint32Array; list: Uint32Array } {
  let known = facesAround.get(triangles)
  if (!known) {
    const most = triangles.reduce((m, v) => Math.max(m, v), 0)
    const start = new Uint32Array(most + 2)
    for (const v of triangles) start[v]++
    for (let i = 1; i < start.length; i++) start[i] += start[i - 1]
    const list = new Uint32Array(triangles.length)
    for (let i = 0; i < triangles.length; i++) list[--start[triangles[i]]] = i - (i % 3)
    facesAround.set(triangles, (known = { start, list }))
  }
  return known
}

/** Walks over a surface from a given triangle to the place nearest to a point. */
class Walker {
  face = 0
  u = 0
  v = 0
  private best = 0
  private side = 0
  private readonly fans: { start: Uint32Array; list: Uint32Array }

  constructor(private readonly triangles: Uint32Array, private readonly q: ArrayLike<number>) {
    this.fans = fans(triangles)
  }

  /** Signed distance from the surface: positive outside. */
  get gap(): number {
    return (this.side < 0 ? -1 : 1) * Math.sqrt(this.best)
  }

  walk(x: number, y: number, z: number, from: number): void {
    const { triangles: t, fans: { start, list } } = this
    this.best = Infinity
    this.test(x, y, z, from)
    // inside its triangle a point has arrived; on an edge or a corner the way may go on
    for (let hop = 0; hop < 40 && (this.u <= 0 || this.v <= 0 || this.u + this.v >= 1); hop++) {
      const at = this.face
      const w = [1 - this.u - this.v, this.u, this.v]
      let on = false
      for (let c = 0; c < 3; c++) {
        if (w[c] <= 0) continue
        const corner = t[at + c]
        for (let k = start[corner]; k < start[corner + 1]; k++) if (list[k] !== at && this.test(x, y, z, list[k])) on = true
      }
      if (!on) break
    }
  }

  private test(x: number, y: number, z: number, f: number): boolean {
    const { triangles: t, q } = this
    const a = t[f] * 3, b = t[f + 1] * 3, c = t[f + 2] * 3
    const ax = q[a], ay = q[a + 1], az = q[a + 2]
    const bx = q[b] - ax, by = q[b + 1] - ay, bz = q[b + 2] - az
    const cx = q[c] - ax, cy = q[c + 1] - ay, cz = q[c + 2] - az
    const rx = x - ax, ry = y - ay, rz = z - az
    const d1 = bx * rx + by * ry + bz * rz, d2 = cx * rx + cy * ry + cz * rz
    const bb = bx * bx + by * by + bz * bz, bc = bx * cx + by * cy + bz * cz, cc = cx * cx + cy * cy + cz * cz
    const d3 = d1 - bb, d4 = d2 - bc, d5 = d1 - bc, d6 = d2 - cc
    const A = d3 * d6 - d5 * d4, B = d5 * d2 - d1 * d6, C = d1 * d4 - d3 * d2
    let s = 0
    let w = 0
    if (d1 <= 0 && d2 <= 0) s = w = 0
    else if (d3 >= 0 && d4 <= d3) s = 1
    else if (d6 >= 0 && d5 <= d6) w = 1
    else if (C <= 0 && d1 >= 0 && d3 <= 0) s = d1 / (bb || 1)
    else if (B <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (cc || 1)
    else if (A <= 0 && d4 >= d3 && d5 >= d6) {
      w = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1)
      s = 1 - w
    } else {
      const inv = 1 / (A + B + C || 1)
      s = B * inv
      w = C * inv
    }
    const dx = rx - bx * s - cx * w, dy = ry - by * s - cy * w, dz = rz - bz * s - cz * w
    const d = dx * dx + dy * dy + dz * dz
    if (d >= this.best) return false
    this.best = d
    this.face = f
    this.u = s
    this.v = w
    this.side = dx * (by * cz - bz * cy) + dy * (bz * cx - bx * cz) + dz * (bx * cy - by * cx)
    return true
  }
}

function walkAll(positions: ArrayLike<number>, { triangles, positions: q }: Pick<ContactTree, 'triangles' | 'positions'>, from: (vertex: number) => number): Contacts {
  const n = positions.length / 3
  const out: Contacts = { face: new Uint32Array(n), u: new Float32Array(n), v: new Float32Array(n), gap: new Float32Array(n) }
  const walker = new Walker(triangles, q)
  for (let i = 0; i < n; i++) {
    walker.walk(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], from(i))
    out.face[i] = walker.face
    out.u[i] = walker.u
    out.v[i] = walker.v
    out.gap[i] = walker.gap
  }
  return out
}

/**
 * Finds the nearest point of the form for every cloth vertex. The tree is asked once per small cell of space;
 * the other points of a cell walk on from there, which is many times cheaper.
 */
export function touch(positions: ArrayLike<number>, tree: ContactTree): Contacts {
  const cells = new Map<number, number>()
  let last = [0, 0, 0]
  const at = (x: number) => Math.floor(x / 0.014) + 512
  return walkAll(positions, tree, (i) => {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    const key = (at(x) * 1024 + at(y)) * 1024 + at(z)
    let face = cells.get(key)
    if (face === undefined) {
      // the last contact found is never far, which gives the search a short limit
      const most = Math.sqrt((x - last[0]) ** 2 + (y - last[1]) ** 2 + (z - last[2]) ** 2) * 1.001 + 1e-5
      if (!tree.closest(x, y, z, cells.size ? most : Infinity)) tree.closest(x, y, z, Infinity)
      cells.set(key, (face = tree.face))
      last = [x - tree.dx, y - tree.dy, z - tree.dz]
    }
    return face
  })
}

/**
 * Contacts of cloth that has moved or was posed anew: each point walks on from its old contact. A sleeve
 * beside the trunk stays with its arm that way.
 */
export const follow = (positions: ArrayLike<number>, surface: Pick<ContactTree, 'triangles' | 'positions'>, from: Contacts): Contacts => walkAll(positions, surface, (i) => from.face[i])

/** Moves cloth that lies inside or too close to the surface out to the clearance, along the contacts found before. */
export function lift(positions: Float32Array, contacts: Contacts, tree: ContactTree, clearance: number | ((vertex: number) => number), reach = 0.05): number {
  const { triangles: t, positions: q } = tree
  let moved = 0
  for (let i = 0; i < contacts.gap.length; i++) {
    const room = typeof clearance === 'number' ? clearance : clearance(i)
    const flat = Math.abs(contacts.gap[i])
    if (flat > reach || (contacts.gap[i] > 0 && flat >= room && contacts.u[i] > 0 && contacts.v[i] > 0 && contacts.u[i] + contacts.v[i] < 1)) continue
    const f = contacts.face[i]
    const [a, b, c] = [t[f] * 3, t[f + 1] * 3, t[f + 2] * 3]
    const bx = q[b] - q[a], by = q[b + 1] - q[a + 1], bz = q[b + 2] - q[a + 2]
    const cx = q[c] - q[a], cy = q[c + 1] - q[a + 1], cz = q[c + 2] - q[a + 2]
    let nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
    nx /= l
    ny /= l
    nz /= l
    // the contact point lies in the plane of the triangle, so any corner gives the height above it
    const gap = (positions[i * 3] - q[a]) * nx + (positions[i * 3 + 1] - q[a + 1]) * ny + (positions[i * 3 + 2] - q[a + 2]) * nz
    if (gap >= room) continue
    // beside an edge the point can be outside although it lies behind the plane of the nearest triangle
    if (gap < 0 && -gap < 0.5 * flat) continue
    positions[i * 3] += nx * (room - gap)
    positions[i * 3 + 1] += ny * (room - gap)
    positions[i * 3 + 2] += nz * (room - gap)
    contacts.gap[i] = room
    moved++
  }
  return moved
}

/** Finds contacts and lifts the cloth off the surface in one go. */
export const pushOut = (positions: Float32Array, tree: ContactTree, clearance: number | ((vertex: number) => number), reach = 0.05): number => lift(positions, touch(positions, tree), tree, clearance, reach)

/** Bones clothes do not follow, and the bone that carries them instead. */
const CARRIER = (() => {
  const map = Uint16Array.from({ length: SKIN_BONE_COUNT }, (_, i) => i)
  const names = Object.keys(BONE)
  for (const name of names) {
    const side = name.slice(-1)
    if (/^(thumb|index|middle|ring|pinky)_/.test(name) || name.startsWith('hand_')) map[BONE[name]] = BONE[`lowerarm_${side}`]
    if (name.startsWith('ball_') || name.startsWith('foot_')) map[BONE[name]] = BONE[`calf_${side}`]
  }
  map[BONE.head] = BONE.neck_01
  return map
})()

export interface WeightOptions {
  hang: Hang
  /** Rounds of smoothing over the cloth. Loose cloth needs more, because its nearest skin changes abruptly. */
  smooth?: number
  /** Separate pieces smaller than this (buttons, rivets) stay rigid. Metres. */
  rigid?: number
  /** Neck weight is shared with the chest, for hoods and collars that rest on the shoulders. */
  collar?: boolean
}

/** Skin weights from the nearest point of the form, smoothed over the cloth. */
export function weightCloth(positions: Float32Array, indices: Uint32Array, contacts: Contacts, form: Form, options: WeightOptions): { bones: Uint16Array; weights: Float32Array } {
  const { hang, smooth = 6, rigid = 0.045 } = options
  if (hang === 'hat') {
    const n = positions.length / 3
    return { bones: new Uint16Array(n * 4).fill(BONE.head), weights: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)) }
  }
  const { plan } = form
  const weld = weldVertices(positions, 1e-5)
  const n = positions.length / 3
  // columns only for the bones in use keep the table small
  const column = new Int16Array(SKIN_BONE_COUNT).fill(-1)
  const used: number[] = []
  const col = (bone: number) => {
    if (column[bone] < 0) {
      column[bone] = used.length
      used.push(bone)
    }
    return column[bone]
  }
  const t = plan.triangles
  const carry = (bone: number) => (hang === 'shoe' ? bone : CARRIER[bone])
  for (let i = 0; i < weld.count; i++) {
    const f = contacts.face[weld.first[i]]
    for (let c = 0; c < 3; c++) for (let k = 0; k < 4; k++) if (plan.weights[t[f + c] * 4 + k] > 0) col(carry(plan.bones[t[f + c] * 4 + k]))
  }
  for (const name of hang === 'skirt' ? ['pelvis', 'thigh_l', 'thigh_r', 'spine_01'] : ['spine_03']) col(BONE[name])
  const width = used.length
  const table = new Float32Array(weld.count * width)
  for (let i = 0; i < weld.count; i++) {
    const at = weld.first[i]
    const f = contacts.face[at]
    for (let c = 0; c < 3; c++) {
      const share = c === 0 ? 1 - contacts.u[at] - contacts.v[at] : c === 1 ? contacts.u[at] : contacts.v[at]
      const from = t[f + c] * 4
      if (share > 0) for (let k = 0; k < 4; k++) if (plan.weights[from + k] > 0) table[i * width + column[carry(plan.bones[from + k])]] += share * plan.weights[from + k]
    }
  }
  if (options.collar) {
    const [neck, chest] = [column[BONE.neck_01], column[BONE.spine_03]]
    if (neck >= 0)
      for (let i = 0; i < weld.count; i++) {
        table[i * width + chest] += table[i * width + neck] * 0.55
        table[i * width + neck] *= 0.45
      }
  }
  if (hang === 'skin') freeNeck(table, width, column, positions, weld, form)
  if (hang === 'skirt') hangFromHips(table, width, column, positions, weld, form)

  const { start, list } = graph(indices, weld)
  // bone by bone: one narrow column at a time stays in the processor's cache
  if (smooth > 0) {
    let column = new Float32Array(weld.count)
    let next = new Float32Array(weld.count)
    for (let b = 0; b < width; b++) {
      let used = false
      for (let i = 0; i < weld.count; i++) used = (column[i] = table[i * width + b]) > 0 || used
      if (!used) continue
      for (let round = 0; round < smooth; round++) {
        for (let i = 0; i < weld.count; i++) {
          const from = start[i]
          const to = start[i + 1]
          let sum = 0
          for (let j = from; j < to; j++) sum += column[list[j]]
          next[i] = to > from ? column[i] * 0.5 + (sum * 0.5) / (to - from) : column[i]
        }
        ;[column, next] = [next, column]
      }
      for (let i = 0; i < weld.count; i++) table[i * width + b] = column[i]
    }
  }
  if (rigid > 0) stiffen(table, width, positions, weld, start, list, rigid)

  const bones = new Uint16Array(n * 4)
  const weights = new Float32Array(n * 4)
  const spare = new Float32Array(width)
  const pickedBones = new Uint16Array(weld.count * 4)
  const pickedWeights = new Float32Array(weld.count * 4)
  for (let i = 0; i < weld.count; i++) {
    for (let b = 0; b < width; b++) spare[b] = table[i * width + b]
    let total = 0
    for (let k = 0; k < 4; k++) {
      let best = 0
      for (let b = 1; b < width; b++) if (spare[b] > spare[best]) best = b
      if (spare[best] <= 1e-4) break
      pickedBones[i * 4 + k] = used[best]
      pickedWeights[i * 4 + k] = spare[best]
      total += spare[best]
      spare[best] = 0
    }
    if (total === 0) {
      pickedBones[i * 4] = BONE.pelvis
      pickedWeights[i * 4] = total = 1
    }
    for (let k = 0; k < 4; k++) pickedWeights[i * 4 + k] /= total
  }
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 4; k++) {
      bones[i * 4 + k] = pickedBones[weld.id[i] * 4 + k]
      weights[i * 4 + k] = pickedWeights[weld.id[i] * 4 + k]
    }
  return { bones, weights }
}

/**
 * Skin beside the neck follows the arms a little. Cloth sewn into a neckline does not: it would open to a V
 * when the arms go down. Arm weight fades out from the shoulder joint inwards, in favour of chest and collarbone.
 */
function freeNeck(table: Float32Array, width: number, column: Int16Array, p: Float32Array, weld: Weld, form: Form): void {
  const chest = column[BONE.spine_03]
  for (const side of ['l', 'r']) {
    const arm = column[BONE[`upperarm_${side}`]]
    if (arm < 0) continue
    const joint = Math.abs(form.fitJoint(`upperarm_${side}`)[0])
    for (let i = 0; i < weld.count; i++) {
      const w = table[i * width + arm]
      if (!w) continue
      const x = Math.abs(p[weld.first[i] * 3])
      const keep = Math.min(1, Math.max(0, (x - joint + 0.085) / 0.075))
      const moved = w * (1 - keep * keep * (3 - 2 * keep))
      table[i * width + arm] -= moved
      table[i * width + chest] += moved
    }
  }
}

/** Rounds a front neckline that comes to a point, by lifting its middle. Cloth below follows ever less. */
export function roundNeck(positions: Float32Array, form: Form, lift: number): void {
  const chest = form.fitJoint('spine_03')
  let top = -Infinity
  for (let i = 0; i < positions.length; i += 3) if (Math.abs(positions[i] - chest[0]) < 0.006 && positions[i + 2] > chest[2] + 0.02) top = Math.max(top, positions[i + 1])
  if (top === -Infinity) return
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i + 2] < chest[2]) continue
    const x = (positions[i] - chest[0]) / 0.042
    const down = Math.min(1, Math.max(0, 1 - (top - positions[i + 1]) / 0.12))
    positions[i + 1] += lift * Math.exp(-x * x) * down * down * (3 - 2 * down)
  }
}

/**
 * Below the hips a skirt is one tube around two legs. Nearest skin would tear it between them, so the legs
 * share it smoothly from side to side, and the pelvis keeps a part of it down to the hem.
 */
function hangFromHips(table: Float32Array, width: number, column: Int16Array, positions: Float32Array, weld: Weld, form: Form): void {
  const [left, right] = [form.world.p[BONE.thigh_l], form.world.p[BONE.thigh_r]]
  const hip = (left[1] + right[1]) / 2
  const middle = (left[0] + right[0]) / 2
  const spread = Math.abs(left[0] - right[0])
  const knee = form.world.p[BONE.calf_l][1]
  for (let i = 0; i < weld.count; i++) {
    const at = weld.first[i] * 3
    const down = (hip + 0.05 - positions[at + 1]) / (hip - knee)
    if (down <= 0) continue
    const free = Math.min(1, down * 2.2)
    const x = (positions[at] - middle) / (spread * 1.5)
    const side = Math.min(1, Math.max(0, 0.5 + x))
    const smooth = side * side * (3 - 2 * side)
    const legs = 0.72 * Math.min(1, down * 1.6)
    const o = i * width
    for (let b = 0; b < width; b++) table[o + b] *= 1 - free
    table[o + column[BONE.pelvis]] += free * (1 - legs)
    table[o + column[BONE.thigh_l]] += free * legs * smooth
    table[o + column[BONE.thigh_r]] += free * legs * (1 - smooth)
  }
}

/** Gives every small separate piece one common set of weights. */
function stiffen(table: Float32Array, width: number, positions: Float32Array, weld: Weld, start: Uint32Array, list: Uint32Array, limit: number): void {
  const seen = new Uint8Array(weld.count)
  const stack: number[] = []
  const mean = new Float32Array(width)
  for (let s = 0; s < weld.count; s++) {
    if (seen[s]) continue
    const piece: number[] = []
    const [lo, hi] = [[9, 9, 9], [-9, -9, -9]]
    seen[s] = 1
    stack.push(s)
    while (stack.length) {
      const a = stack.pop()!
      piece.push(a)
      const o = weld.first[a] * 3
      for (let c = 0; c < 3; c++) {
        lo[c] = Math.min(lo[c], positions[o + c])
        hi[c] = Math.max(hi[c], positions[o + c])
      }
      for (let j = start[a]; j < start[a + 1]; j++)
        if (!seen[list[j]]) {
          seen[list[j]] = 1
          stack.push(list[j])
        }
    }
    if (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) > limit) continue
    mean.fill(0)
    for (const a of piece) for (let b = 0; b < width; b++) mean[b] += table[a * width + b] / piece.length
    for (const a of piece) table.set(mean, a * width)
  }
}

/** Undoes linear blend skinning: where a posed vertex was at rest. */
export function unpose(positions: Float32Array, bones: ArrayLike<number>, weights: ArrayLike<number>, matrices: ArrayLike<number>): Float32Array {
  const out = new Float32Array(positions.length)
  const m = new Float64Array(12)
  for (let v = 0, n = positions.length / 3; v < n; v++) {
    m.fill(0)
    for (let k = 0; k < 4; k++) {
      const w = weights[v * 4 + k]
      if (!w) continue
      const at = bones[v * 4 + k] * 16
      for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[c * 3 + r] += w * matrices[at + c * 4 + r]
    }
    const [a, b, c, d, e, f, g, h, i] = m
    const x = positions[v * 3] - m[9]
    const y = positions[v * 3 + 1] - m[10]
    const z = positions[v * 3 + 2] - m[11]
    const det = a * (e * i - h * f) - d * (b * i - h * c) + g * (b * f - e * c)
    // rows of the inverse of [a d g; b e h; c f i]
    out[v * 3] = ((e * i - h * f) * x + (g * f - d * i) * y + (d * h - g * e) * z) / det
    out[v * 3 + 1] = ((h * c - b * i) * x + (a * i - g * c) * y + (g * b - a * h) * z) / det
    out[v * 3 + 2] = ((b * f - e * c) * x + (d * c - a * f) * y + (a * e - d * b) * z) / det
  }
  return out
}

/**
 * Cloth cut around spread arms stands up on the shoulders once the arms come down. Gravity pulls it onto the
 * shoulders, chest and upper back, so the space above them is taken out there. The amount comes from a smooth
 * field on the form, which moves seams, stitches and folds together with the cloth below them.
 */
export function restOnShoulders(positions: Float32Array, contacts: Contacts, form: Form, surface: Pick<Surface, 'points' | 'normals'>, isShell: (vertex: number) => boolean, room: number, least: (vertex: number) => number): void {
  const { plan, rig } = form
  const { points, normals: restNormals } = surface
  const n = plan.source.length
  const height = new Float32Array(n)
  const count = new Float32Array(n)
  const t = plan.triangles
  for (let i = 0; i < contacts.gap.length; i++) {
    if (!isShell(i) || contacts.gap[i] < 0 || contacts.gap[i] > 0.12) continue
    for (let c = 0; c < 3; c++) {
      const v = t[contacts.face[i] + c]
      height[v] += contacts.gap[i]
      count[v]++
    }
  }
  const armpit = (rig.joints.upperarm_l[1] + rig.joints.upperarm_r[1]) / 2 - 0.09
  const drop = new Float32Array(n)
  for (let v = 0; v < n; v++) {
    if (!count[v]) continue
    const y = points[v * 3 + 1]
    const up = Math.min(1, Math.max(0, (restNormals[v * 3 + 1] + 0.35) / 0.6))
    const high = Math.min(1, Math.max(0, (y - armpit) / 0.08))
    drop[v] = Math.max(0, height[v] / count[v] - room) * up * high
  }
  form.blur(drop, 10)
  for (let i = 0; i < contacts.gap.length; i++) {
    const f = contacts.face[i]
    const b = [1 - contacts.u[i] - contacts.v[i], contacts.u[i], contacts.v[i]]
    let d = 0
    const normal = [0, 0, 0]
    for (let c = 0; c < 3; c++) {
      d += b[c] * drop[t[f + c]]
      for (let k = 0; k < 3; k++) normal[k] += b[c] * restNormals[t[f + c] * 3 + k]
    }
    // keep the thickness of folds and trims: nothing sinks below the clearance
    d = Math.min(d, Math.max(0, contacts.gap[i] - least(i)))
    for (let k = 0; k < 3; k++) positions[i * 3 + k] -= normal[k] * d
  }
}

/** Vertex normals averaged over sewn edges, unless the cloth turns sharply there. */
export function clothNormals(positions: Float32Array, indices: Uint32Array, weld = weldVertices(positions)): Float32Array {
  const own = new Float32Array(positions.length)
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3]
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (let k = 0; k < 3; k++) {
      const v = indices[i + k] * 3
      own[v] += nx
      own[v + 1] += ny
      own[v + 2] += nz
    }
  }
  const shared = new Float32Array(weld.count * 3)
  for (let i = 0; i < weld.id.length; i++) for (let k = 0; k < 3; k++) shared[weld.id[i] * 3 + k] += own[i * 3 + k]
  const out = new Float32Array(positions.length)
  for (let i = 0; i < weld.id.length; i++) {
    const s = weld.id[i] * 3
    const ls = Math.sqrt(shared[s] ** 2 + shared[s + 1] ** 2 + shared[s + 2] ** 2)
    const lo = Math.sqrt(own[i * 3] ** 2 + own[i * 3 + 1] ** 2 + own[i * 3 + 2] ** 2)
    const same = own[i * 3] * shared[s] + own[i * 3 + 1] * shared[s + 1] + own[i * 3 + 2] * shared[s + 2]
    const from = lo < 1e-20 || (ls > 1e-20 && same > 0.55 * ls * lo) ? shared : own
    const at = from === shared ? s : i * 3
    const l = (from === shared ? ls : lo) || 1
    for (let k = 0; k < 3; k++) out[i * 3 + k] = from[at + k] / l
    if (!out[i * 3] && !out[i * 3 + 1] && !out[i * 3 + 2]) out[i * 3 + 1] = 1
  }
  return out
}

/**
 * Moves cloth that lies in the body to its surface, and takes the cloth around along, so that folds survive.
 * Used for clothes that already have their shape and only meet another body or other clothes below.
 */
export function settle(positions: Float32Array, indices: Uint32Array, tree: ContactTree, room: number | ((vertex: number) => number), hint?: Contacts): Contacts {
  const weld = weldVertices(positions, 1e-5)
  const { start, list } = graph(indices, weld)
  const n = weld.count
  let contacts: Contacts | undefined
  for (let round = 0; round < 3; round++) {
    const before = positions.slice()
    contacts = contacts ? follow(positions, tree, contacts) : (hint ?? touch(positions, tree))
    if (!lift(positions, contacts, tree, room, 0.06)) return contacts
    let move = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) move[i * 3 + c] = positions[weld.first[i] * 3 + c] - before[weld.first[i] * 3 + c]
    for (let blur = 0; blur < 8; blur++) {
      const next = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) {
        const [from, to] = [start[i], start[i + 1]]
        for (let c = 0; c < 3; c++) {
          let sum = move[i * 3 + c]
          for (let k = from; k < to; k++) sum += move[list[k] * 3 + c]
          next[i * 3 + c] = sum / (to - from + 1)
        }
      }
      move = next
    }
    for (let v = 0; v < weld.id.length; v++) for (let c = 0; c < 3; c++) positions[v * 3 + c] = before[v * 3 + c] + move[weld.id[v] * 3 + c]
  }
  contacts = follow(positions, tree, contacts!)
  lift(positions, contacts, tree, room, 0.06)
  return contacts
}

const BIN = 0.008

/** The back of a top hangs straight across the hollow between the hips instead of following it. */
export function spanSeat(positions: Float32Array, form: Form): void {
  const { pelvis, thigh_l: hip } = form.rig.joints
  const low = hip[1] - 0.12
  const count = Math.ceil((pelvis[1] + 0.12 - low) / BIN)
  const [sum, share] = [new Float32Array(count), new Float32Array(count)]
  const each = (visit: (o: number, x: number, bin: number) => void) => {
    for (let o = 0; o < positions.length; o += 3) {
      const [x, bin] = [Math.abs(positions[o]), Math.floor((positions[o + 1] - low) / BIN)]
      if (x < 0.05 && bin >= 0 && bin < count && positions[o + 2] < pelvis[2] - 0.03) visit(o, x, bin)
    }
  }
  each((o, x, bin) => {
    if (x < 0.028) return
    for (const b of [bin - 1, bin, bin + 1]) if (b >= 0 && b < count) {
      sum[b] += positions[o + 2]
      share[b]++
    }
  })
  each((o, x, bin) => {
    if (x >= 0.036 || !share[bin]) return
    const by = Math.min(1, (0.036 - x) / 0.012)
    positions[o + 2] += Math.min(0, sum[bin] / share[bin] - positions[o + 2]) * by
  })
}

/** Lays the lower end of a top close to the hips, so that trousers and skirts fit over it. */
export function tuckIn(positions: Float32Array, contacts: Contacts, form: Form): void {
  const { rest, restNormals, plan, rig } = form
  const waist = rig.joints.pelvis[1] + 0.055
  for (let i = 0; i < contacts.gap.length; i++) {
    const y = positions[i * 3 + 1]
    const t = Math.min(1, Math.max(0, (waist + 0.07 - y) / 0.07))
    if (!t || Math.abs(positions[i * 3]) > 0.32) continue
    const share = t * t * (3 - 2 * t)
    const w = [1 - contacts.u[i] - contacts.v[i], contacts.u[i], contacts.v[i]]
    for (let c = 0; c < 3; c++) {
      let at = 0
      for (let k = 0; k < 3; k++) {
        const v = plan.triangles[contacts.face[i] + k] * 3 + c
        at += w[k] * (rest[v] + restNormals[v] * 0.0035)
      }
      positions[i * 3 + c] += (at - positions[i * 3 + c]) * share
    }
  }
}
