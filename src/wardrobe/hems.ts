/** Gives cut edges a folded hem, so that cloth never ends in a line without thickness. */
import { pick, type Sheet } from './cloth-mesh'
import { cutAlong } from './draft'
import { weldVertices, type Weld } from './tailor'
import { contactTree } from './tree'

export interface HemOptions {
  /** Thickness of the fold in metres. */
  thick?: number
  /** Depth of the inside of the hem in metres. */
  deep?: number
  /** Edges that need no hem, for example because the cloth already turns inwards there. */
  skip?: (vertex: number) => boolean
}

/** Two corners of an edge with cloth on one side only, and the welded point across its triangle. */
type BorderEdge = [corner: number, next: number, opposite: number]

/** Finds the open edges of cloth, sewn seams not counted, and a normal for each welded point. */
function borders(p: Float32Array, indices: Uint32Array): { weld: Weld; open: BorderEdge[]; normals: Float32Array } {
  const weld = weldVertices(p, 1e-5)
  const n = weld.count
  const normals = new Float32Array(n * 3)
  // every edge is entered once per direction; an edge without its opposite lies on a border
  const size = 1 << Math.ceil(Math.log2(indices.length * 2 + 2))
  const table = new Int32Array(size).fill(-1)
  const from = (i: number) => weld.id[indices[i]]
  const to = (i: number) => weld.id[indices[i - (i % 3) + ((i + 1) % 3)]]
  const seek = (a: number, b: number): number => {
    let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663)) & (size - 1)
    while (table[h] >= 0 && (from(table[h]) !== a || to(table[h]) !== b)) h = (h + 1) & (size - 1)
    return h
  }
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [weld.first[from(i)] * 3, weld.first[from(i + 1)] * 3, weld.first[from(i + 2)] * 3]
    const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2]
    const fx = p[c] - p[a], fy = p[c + 1] - p[a + 1], fz = p[c + 2] - p[a + 2]
    for (let k = 0; k < 3; k++) {
      const v = from(i + k)
      normals[v * 3] += ey * fz - ez * fy
      normals[v * 3 + 1] += ez * fx - ex * fz
      normals[v * 3 + 2] += ex * fy - ey * fx
      if (v !== to(i + k)) table[seek(v, to(i + k))] = i + k
    }
  }
  const open: BorderEdge[] = []
  for (let i = 0; i < indices.length; i++) {
    const [a, b] = [from(i), to(i)]
    if (a !== b && table[seek(b, a)] < 0 && table[seek(a, b)] === i) open.push([indices[i], indices[i - (i % 3) + ((i + 1) % 3)], from(i - (i % 3) + ((i + 2) % 3))])
  }
  return { weld, open, normals }
}

/**
 * Leaves out the turned-in edges some meshes come with. foldHems makes cleaner ones after the fitting. Cloth that
 * faces the body elsewhere, as in a deep fold, does not start at an open edge and stays.
 */
export function withoutInside(sheet: Sheet, inner: Uint8Array): Sheet {
  const { indices } = sheet
  const { weld, open } = borders(sheet.positions, indices)
  const root = Int32Array.from({ length: weld.count }, (_, i) => i)
  const find = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]]
    return i
  }
  const turned = (i: number) => inner[indices[i]] + inner[indices[i + 1]] + inner[indices[i + 2]] >= 2
  for (let i = 0; i < indices.length; i += 3) {
    if (!turned(i)) continue
    const a = find(weld.id[indices[i]])
    root[find(weld.id[indices[i + 1]])] = a
    root[find(weld.id[indices[i + 2]])] = a
  }
  // a lining follows most of its opening. A few turned triangles at an edge are only a fold
  const facing = new Map(open.map(([a, b]) => [weld.id[a], inner[a] + inner[b] > 1]))
  const edge = new Set<number>()
  for (const loop of loops(weld, open)) if (loop.filter((v) => facing.get(v)).length > loop.length * 0.5) for (const v of loop) edge.add(find(v))
  const kept: number[] = []
  for (let i = 0; i < indices.length; i += 3) if (!turned(i) || !edge.has(find(weld.id[indices[i]]))) kept.push(indices[i], indices[i + 1], indices[i + 2])
  return pick({ ...sheet, indices: Uint32Array.from(kept) }, () => true)
}

/** Height of one row of new cloth, in metres. */
const ROW = 0.012
const TURNS = 72

/** A value for every direction around the trunk, without gaps and without sudden steps. */
class Ring {
  private readonly values = new Float32Array(TURNS)
  private readonly known = new Uint8Array(TURNS)

  constructor(private readonly x: number, private readonly z: number) {}

  private turn(x: number, z: number): number {
    return ((Math.atan2(x - this.x, z - this.z) / (2 * Math.PI) + 1) * TURNS) % TURNS
  }

  add(x: number, z: number, value: number, better: (a: number, b: number) => boolean): void {
    const i = Math.round(this.turn(x, z)) % TURNS
    if (this.known[i] && !better(value, this.values[i])) return
    this.values[i] = value
    this.known[i] = 1
  }

  close(rounds: number): this {
    const { values, known } = this
    for (let r = 0; r < TURNS && known.includes(0); r++)
      for (const [i, had] of known.slice().entries()) {
        if (had) continue
        const [a, b] = [(i + 1) % TURNS, (i + TURNS - 1) % TURNS]
        if (!known[a] && !known[b]) continue
        values[i] = known[a] && known[b] ? (values[a] + values[b]) / 2 : known[a] ? values[a] : values[b]
        known[i] = 1
      }
    for (let r = 0; r < rounds; r++) {
      const v = values.slice()
      for (let i = 0; i < TURNS; i++) values[i] = v[i] * 0.5 + (v[(i + 1) % TURNS] + v[(i + TURNS - 1) % TURNS]) * 0.25
    }
    return this
  }

  at(x: number, z: number): number {
    const t = this.turn(x, z)
    const i = Math.floor(t)
    return this.values[i % TURNS] * (i + 1 - t) + this.values[(i + 1) % TURNS] * (t - i)
  }
}

/** Open edges sorted into closed runs of welded points. */
function loops(weld: Weld, open: readonly BorderEdge[]): number[][] {
  const after = new Map(open.map(([a, b]) => [weld.id[a], weld.id[b]]))
  const seen = new Set<number>()
  const out: number[][] = []
  for (const start of after.keys()) {
    if (seen.has(start)) continue
    const loop: number[] = []
    for (let v: number | undefined = start; v !== undefined && !seen.has(v); v = after.get(v)) {
      seen.add(v)
      loop.push(v)
    }
    out.push(loop)
  }
  return out
}

/** The lowest opening that goes around the trunk, as welded points. */
function lowestLoop(p: Float32Array, weld: Weld, open: readonly BorderEdge[]): Set<number> | null {
  let hem: number[] | null = null
  let low = Infinity
  for (const loop of loops(weld, open)) {
    let [x, y, left, right] = [0, 0, 9, -9]
    for (const v of loop) {
      const at = weld.first[v] * 3
      x += p[at] / loop.length
      y += p[at + 1] / loop.length
      left = Math.min(left, p[at])
      right = Math.max(right, p[at])
    }
    if (right - left < 0.18 || Math.abs(x) > 0.08 || y > low) continue
    low = y
    hem = loop
  }
  return hem && new Set(hem)
}

/** Cuts the lower edge of both trouser legs along a smooth line just above their unevenness. */
export function levelLegs(sheet: Sheet): Sheet {
  const { positions: p } = sheet
  const { weld, open } = borders(p, sheet.indices)
  const values = new Float32Array(p.length / 3).fill(1)
  for (const side of [1, -1]) {
    const edge = loops(weld, open).flat().map((v) => weld.first[v] * 3).filter((o) => p[o] * side > 0 && p[o + 1] < 0.2)
    if (edge.length < 12) continue
    const [cx, cz] = [0, 2].map((c) => edge.reduce((s, o) => s + p[o + c], 0) / edge.length)
    const ring = new Ring(cx, cz)
    for (const o of edge) ring.add(p[o], p[o + 2], p[o + 1], (a, b) => a > b)
    ring.close(12)
    for (let v = 0; v < values.length; v++) if (p[v * 3] * side > 0 && p[v * 3 + 1] < 0.35) values[v] = p[v * 3 + 1] - ring.at(p[v * 3], p[v * 3 + 2]) - 0.006
  }
  return cutAlong(sheet, values, '', null)
}

/**
 * Changes the length of a top at its lower edge. The old hem is cut off, new cloth hangs straight from the
 * cut, and its texture mirrors the cloth above, so folds and weave run on without a visible seam. With
 * `release` the cloth no longer draws in towards the hem, as it does on shirts modelled inside trousers.
 */
export function letDown(sheet: Sheet, length: number, release = false): Sheet {
  if (Math.abs(length) < 0.002) return sheet
  const { positions: p } = sheet
  const { weld, open } = borders(p, sheet.indices)
  const loop = lowestLoop(p, weld, open)
  if (!loop) return sheet
  let [cx, cz] = [0, 0]
  for (const v of loop) {
    cx += p[weld.first[v] * 3] / loop.size
    cz += p[weld.first[v] * 3 + 2] / loop.size
  }
  const height = new Ring(cx, cz)
  for (const v of loop) height.add(p[weld.first[v] * 3], p[weld.first[v] * 3 + 2], p[weld.first[v] * 3 + 1], (a, b) => a < b)
  height.close(3)
  const lost = 0.03
  const trunk = (v: number) => Math.abs(p[v * 3] - cx) < 0.32
  const above = Float32Array.from({ length: p.length / 3 }, (_, v) => (trunk(v) ? p[v * 3 + 1] - height.at(p[v * 3], p[v * 3 + 2]) : 1))
  // a shorter garment loses its old hem as well, which the new one replaces
  const { blend, ...cut } = cutAlong(sheet, above.map((h) => h - Math.max(lost, -length)), '', null)
  const q = cut.positions
  if (release) {
    const reach = 0.11
    const wide = new Ring(cx, cz)
    for (let v = 0; v < above.length; v++) if (trunk(v) && Math.abs(above[v] - reach) < 0.02) wide.add(p[v * 3], p[v * 3 + 2], Math.hypot(p[v * 3] - cx, p[v * 3 + 2] - cz), (a, b) => a > b)
    wide.close(4)
    for (let v = 0; v < blend.length; v++) {
      const [a, b, t] = blend[v]
      const h = above[a] + (above[b] - above[a]) * t
      if (h >= reach) continue
      const [x, z] = [q[v * 3] - cx, q[v * 3 + 2] - cz]
      const r = Math.hypot(x, z) || 1
      const s = 1 - h / reach
      const grow = 1 + (Math.max(1, wide.at(q[v * 3], q[v * 3 + 2]) / r) - 1) * Math.min(1, s * s * (3 - 2 * s) * 1.6)
      q[v * 3] = cx + x * grow
      q[v * 3 + 2] = cz + z * grow
    }
  }
  return length <= -lost ? cut : hangFrom(cut, length + lost)
}

/** Adds cloth below the lowest opening of a sheet. */
function hangFrom(sheet: Sheet, length: number): Sheet {
  const { positions: p, indices } = sheet
  const { weld, open } = borders(p, indices)
  const hem = lowestLoop(p, weld, open)
  if (!hem) return sheet
  const rows = Math.max(1, Math.round(length / ROW))
  const step = length / rows
  // the cut runs across triangles at uneven steps; new rows even that out
  const after = new Map(open.filter(([a]) => hem.has(weld.id[a])).map(([a, b]) => [weld.id[a], weld.id[b]]))
  const even = new Map([...after.keys()].map((v) => [v, [p[weld.first[v] * 3], p[weld.first[v] * 3 + 1], p[weld.first[v] * 3 + 2]]]))
  for (let round = 0; round < 24; round++)
    for (const [a, b] of after) {
      const c = after.get(b)
      const [q, r, s] = [even.get(a), even.get(b), c === undefined ? undefined : even.get(c)]
      if (!q || !r || !s) continue
      const [l, m] = [Math.hypot(q[0] - r[0], q[2] - r[2]) + 1e-6, Math.hypot(s[0] - r[0], s[2] - r[2]) + 1e-6]
      for (let k = 0; k < 3; k++) r[k] = r[k] * 0.4 + ((q[k] * m + s[k] * l) / (l + m)) * 0.6
    }
  const tree = contactTree(p, indices)
  const count = p.length / 3
  const positions = Array.from(p)
  const uvs = Array.from(sheet.uvs)
  const regions = sheet.regions.slice()
  const occlusion = Array.from(sheet.occlusion)
  const triangles = Array.from(indices)
  const made = new Map<number, number>()
  const add = (corner: number, row: number): number => {
    if (!row) return corner
    const key = corner * (rows + 1) + row
    const known = made.get(key)
    if (known !== undefined) return known
    const at = corner * 3
    const drop = step * row
    const goal = even.get(weld.id[corner]) ?? [p[at], p[at + 1], p[at + 2]]
    const share = Math.min(1, row / 3)
    positions.push(p[at] + (goal[0] - p[at]) * share, p[at + 1] + (goal[1] - p[at + 1]) * share - drop, p[at + 2] + (goal[2] - p[at + 2]) * share)
    const above = add(corner, row - 1)
    let place = [uvs[above * 2], uvs[above * 2 + 1]]
    if (tree.closest(p[at], p[at + 1] + drop, p[at + 2], 0.09)) {
      const w = [1 - tree.u - tree.v, tree.u, tree.v]
      const there = [0, 1].map((k) => w.reduce((sum, x, c) => sum + x * sheet.uvs[indices[tree.face + c] * 2 + k], 0))
      // a jump means the nearest cloth is another piece of the layout
      if (Math.hypot(there[0] - place[0], there[1] - place[1]) < 0.08) place = there
    }
    uvs.push(place[0], place[1])
    regions.push(sheet.regions[corner])
    occlusion.push(0)
    made.set(key, count + made.size)
    return count + made.size - 1
  }
  for (const [a, b] of open) {
    if (!hem.has(weld.id[a])) continue
    for (let row = 0; row < rows; row++) {
      const [u, v, x, y] = [add(a, row), add(b, row), add(a, row + 1), add(b, row + 1)]
      triangles.push(v, u, x, v, x, y)
    }
  }
  return { positions: Float32Array.from(positions), uvs: Float32Array.from(uvs), indices: Uint32Array.from(triangles), regions, occlusion: Float32Array.from(occlusion) }
}

/**
 * Adds a rounded lip and an inside wall along every open edge. The wall runs back into the garment, away
 * from the edge. New vertices copy the texture place and region of the edge they grow from.
 */
export function foldHems(sheet: Sheet, { thick = 0.0016, deep = 0.014, skip }: HemOptions = {}): Sheet {
  const { positions: p, indices } = sheet
  const { weld, open: all, normals } = borders(p, indices)
  const point = (id: number, c: number) => p[weld.first[id] * 3 + c]
  const open = skip ? all.filter(([corner]) => !skip(corner)) : all
  if (!open.length) return sheet

  // direction into the cloth, across the edge, averaged where edges meet
  const inward = new Map<number, number[]>()
  for (const [corner, next, opposite] of open) {
    const [a, b] = [weld.id[corner], weld.id[next]]
    const along = [0, 1, 2].map((c) => point(b, c) - point(a, c))
    const l = Math.hypot(...along) || 1
    const to = [0, 1, 2].map((c) => point(opposite, c) - point(a, c))
    const dot = to.reduce((s, x, c) => s + (x * along[c]) / l, 0)
    const across = to.map((x, c) => x - (along[c] / l) * dot)
    const m = Math.hypot(...across) || 1
    for (const v of [a, b]) {
      const sum = inward.get(v) ?? [0, 0, 0]
      for (let c = 0; c < 3; c++) sum[c] += (across[c] / m) * l
      inward.set(v, sum)
    }
  }
  const count = p.length / 3
  const positions = Array.from(p)
  const uvs = Array.from(sheet.uvs)
  const regions = sheet.regions.slice()
  const occlusion = Array.from(sheet.occlusion)
  const triangles = Array.from(indices)
  const made = new Map<number, number>()
  const rows = [[-0.35, 0.1, -0.1], [-0.35, 0.9, 0.06], [0, 1, 0.16], [0.5, 1, 0.55], [1, 1, 1]]
  const tree = contactTree(p, indices)
  // the turned-in cloth needs a texture layout of its own, or its tangents are undefined and it sparkles
  const inside = new Map<number, [number, number]>()
  const layoutOf = (corner: number, at: number[]): [number, number] => {
    const known = inside.get(corner)
    if (known) return known
    const { uvs } = sheet
    const [u, v] = [uvs[corner * 2], uvs[corner * 2 + 1]]
    let step: [number, number] = [0.004, 0.004]
    if (tree.closest(at[0], at[1], at[2], deep)) {
      const share = [1 - tree.u - tree.v, tree.u, tree.v]
      const d = [-u, -v]
      for (let c = 0; c < 3; c++) for (let k = 0; k < 2; k++) d[k] += share[c] * uvs[indices[tree.face + c] * 2 + k]
      const l = Math.hypot(d[0], d[1])
      // a larger step means the nearest cloth is another piece of the layout
      if (l > 1e-5 && l < 0.12) step = [d[0], d[1]]
    }
    inside.set(corner, step)
    return step
  }
  const add = (corner: number, row: number): number => {
    const key = corner * rows.length + row
    const known = made.get(key)
    if (known !== undefined) return known
    const id = weld.id[corner]
    const into = inward.get(id)!
    const li = Math.hypot(...into) || 1
    const normal = [normals[id * 3], normals[id * 3 + 1], normals[id * 3 + 2]]
    const ln = Math.hypot(...normal) || 1
    const [run, sink, share] = rows[row]
    const reach = run < 0 ? run * thick * 2 : run * deep
    const at = [0, 1, 2].map((c) => p[corner * 3 + c] + (into[c] / li) * reach)
    // the wall follows the bend of the cloth, or it would come out on the other side
    if (run > 0 && tree.closest(at[0], at[1], at[2], deep)) {
      const away = [tree.dx, tree.dy, tree.dz]
      const under = [tree.nx, tree.ny, tree.nz]
      const same = under[0] * normal[0] + under[1] * normal[1] + under[2] * normal[2] > 0
      for (let c = 0; c < 3; c++) positions.push(at[c] - away[c] - (same ? under[c] : normal[c] / ln) * thick * sink)
    } else for (let c = 0; c < 3; c++) positions.push(at[c] - (normal[c] / ln) * thick * sink)
    const step = layoutOf(corner, [0, 1, 2].map((c) => p[corner * 3 + c] + (into[c] / li) * deep))
    uvs.push(sheet.uvs[corner * 2] + step[0] * share, sheet.uvs[corner * 2 + 1] + step[1] * share)
    regions.push(sheet.regions[corner])
    occlusion.push(row === rows.length - 1 ? 0.7 : 0.15 * row)
    made.set(key, count + made.size)
    return count + made.size - 1
  }
  for (const [a, b] of open) {
    let [u, v] = [a, b]
    for (let row = 0; row < rows.length; row++) {
      const [x, y] = [add(a, row), add(b, row)]
      triangles.push(v, u, x, v, x, y)
      ;[u, v] = [x, y]
    }
  }
  return { positions: Float32Array.from(positions), uvs: Float32Array.from(uvs), indices: Uint32Array.from(triangles), regions, occlusion: Float32Array.from(occlusion) }
}
