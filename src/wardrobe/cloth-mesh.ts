/** Cloth surfaces between the pattern cutters and the finished garment. */
import type { RigMesh } from '@/avatar/types'
import { cross, dot, mul, sub, unit, type Vec3 } from '@/core/vec'

/** A garment mesh with what the wardrobe itself needs on top of the shared fields. */
export interface ClothMesh extends RigMesh {
  /** Per vertex: how deep it lies in a fold, 0 open to 1 closed. The garment shader reads it. */
  shade: Float32Array
  /** Three base mesh vertices and weights per vertex. They carry the cloth along while a body slider moves. */
  bindIds: Uint16Array
  bindWeights: Float32Array
  /** Where a print lies, in metres: around the body or limb, and along it. Left out where the texture layout already runs along the threads. */
  threads?: Float32Array
}

export const isCloth = (mesh: RigMesh): mesh is ClothMesh => 'bindIds' in mesh

/** One cloth surface with a region name per vertex. */
export interface Sheet {
  positions: Float32Array
  uvs: Float32Array
  indices: Uint32Array
  regions: string[]
  occlusion: Float32Array
}

/** Keeps the triangles a test accepts and drops vertices that are no longer used. */
export function pick(sheet: Sheet, keep: (region: string) => boolean): Sheet {
  const n = sheet.regions.length
  const map = new Int32Array(n).fill(-1)
  const from: number[] = []
  const indices: number[] = []
  for (let i = 0; i < sheet.indices.length; i += 3) {
    if (!keep(sheet.regions[sheet.indices[i]])) continue
    for (let k = 0; k < 3; k++) {
      const v = sheet.indices[i + k]
      if (map[v] < 0) {
        map[v] = from.length
        from.push(v)
      }
      indices.push(map[v])
    }
  }
  const m = from.length
  const out: Sheet = { positions: new Float32Array(m * 3), uvs: new Float32Array(m * 2), indices: Uint32Array.from(indices), regions: from.map((v) => sheet.regions[v]), occlusion: new Float32Array(m) }
  from.forEach((v, i) => {
    for (let c = 0; c < 3; c++) out.positions[i * 3 + c] = sheet.positions[v * 3 + c]
    for (let c = 0; c < 2; c++) out.uvs[i * 2 + c] = sheet.uvs[v * 2 + c]
    out.occlusion[i] = sheet.occlusion[v]
  })
  return out
}

/**
 * Places for prints on clothes whose texture layout is packed at odd angles. A pattern runs around and along the
 * trunk or the limb and mirrors at the sides, where the seams are. `axis` gives the axis of a piece from the
 * middle of its vertices and the share of them on an arm.
 */
export function threadsOf(positions: Float32Array, indices: Uint32Array, arm: Float32Array, axis: (middle: Vec3, arm: number) => [from: Vec3, to: Vec3, radius: number]): Float32Array {
  const n = positions.length / 3
  const root = Int32Array.from({ length: n }, (_, i) => i)
  const find = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]]
    return i
  }
  for (let i = 0; i < indices.length; i += 3) {
    root[find(indices[i + 1])] = find(indices[i])
    root[find(indices[i + 2])] = find(indices[i])
  }
  const sums = new Map<number, number[]>()
  for (let v = 0; v < n; v++) {
    const r = find(v)
    let sum = sums.get(r)
    if (!sum) sums.set(r, (sum = [0, 0, 0, 0, 0]))
    for (let c = 0; c < 3; c++) sum[c] += positions[v * 3 + c]
    sum[3] += arm[v]
    sum[4]++
  }
  const frames = new Map([...sums].map(([r, s]) => {
    const [from, to, radius] = axis([s[0] / s[4], s[1] / s[4], s[2] / s[4]], s[3] / s[4])
    const up = unit(sub(from, to))
    const side = unit(sub([1, 0, 0], mul(up, up[0])))
    return [r, { from, up, side, front: cross(side, up), radius }]
  }))
  const out = new Float32Array(n * 2)
  for (let v = 0; v < n; v++) {
    const f = frames.get(find(v))
    if (!f) continue
    const d: Vec3 = [positions[v * 3] - f.from[0], positions[v * 3 + 1] - f.from[1], positions[v * 3 + 2] - f.from[2]]
    out[v * 2] = Math.atan2(dot(d, f.side), Math.abs(dot(d, f.front))) * f.radius
    out[v * 2 + 1] = dot(d, f.up)
  }
  return out
}

/** Copies the listed triangles of a mesh into a mesh of its own. */
export function extract(mesh: ClothMesh, triangles: ArrayLike<number>): ClothMesh {
  const map = new Int32Array(mesh.positions.length / 3).fill(-1)
  const from: number[] = []
  const indices = new Uint32Array(triangles.length)
  for (let i = 0; i < triangles.length; i++) {
    const v = triangles[i]
    if (map[v] < 0) {
      map[v] = from.length
      from.push(v)
    }
    indices[i] = map[v]
  }
  const take = <T extends Float32Array | Uint16Array>(source: T, size: number): T => {
    const out = new (source.constructor as new (n: number) => T)(from.length * size)
    for (let i = 0; i < from.length; i++) for (let c = 0; c < size; c++) out[i * size + c] = source[from[i] * size + c]
    return out
  }
  return {
    positions: take(mesh.positions, 3),
    normals: take(mesh.normals, 3),
    uvs: take(mesh.uvs, 2),
    indices,
    bones: take(mesh.bones, 4),
    weights: take(mesh.weights, 4),
    ...(mesh.threads ? { threads: take(mesh.threads, 2) } : {}),
    shade: take(mesh.shade, 1),
    bindIds: take(mesh.bindIds, 3),
    bindWeights: take(mesh.bindWeights, 3),
  }
}

/** Metres on the cloth per unit of texture coordinate, so that weaves keep their true size on any UV layout. */
export function metresPerUv(mesh: Pick<RigMesh, 'positions' | 'uvs' | 'indices'>): number {
  let area = 0
  let flat = 0
  const { positions: p, uvs: t, indices } = mesh
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]]
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2]
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2]
    area += Math.sqrt((uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2)
    flat += Math.abs((t[b * 2] - t[a * 2]) * (t[c * 2 + 1] - t[a * 2 + 1]) - (t[c * 2] - t[a * 2]) * (t[b * 2 + 1] - t[a * 2 + 1]))
  }
  return flat > 1e-12 ? Math.sqrt(area / flat) : 1
}

/**
 * Rescales the texture coordinates of each region to metres along both axes. Pattern pieces of one garment
 * come in different scales, and their weaves would not match at the seams.
 */
export function squareUvs(sheet: Pick<Sheet, 'positions' | 'uvs' | 'indices' | 'regions'>): void {
  const { positions: p, uvs: t, indices, regions } = sheet
  const sums = new Map<string, [area: number, u: number, v: number]>()
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]]
    const ex = p[b * 3] - p[a * 3], ey = p[b * 3 + 1] - p[a * 3 + 1], ez = p[b * 3 + 2] - p[a * 3 + 2]
    const fx = p[c * 3] - p[a * 3], fy = p[c * 3 + 1] - p[a * 3 + 1], fz = p[c * 3 + 2] - p[a * 3 + 2]
    const s1 = t[b * 2] - t[a * 2], t1 = t[b * 2 + 1] - t[a * 2 + 1], s2 = t[c * 2] - t[a * 2], t2 = t[c * 2 + 1] - t[a * 2 + 1]
    const det = s1 * t2 - s2 * t1
    const area = Math.sqrt((ey * fz - ez * fy) ** 2 + (ez * fx - ex * fz) ** 2 + (ex * fy - ey * fx) ** 2)
    if (Math.abs(det) < area * 1e-3 || area < 1e-12) continue
    let sum = sums.get(regions[a])
    if (!sum) sums.set(regions[a], (sum = [0, 0, 0]))
    const share = area / Math.abs(det)
    sum[0] += area
    sum[1] += share * Math.sqrt((ex * t2 - fx * t1) ** 2 + (ey * t2 - fy * t1) ** 2 + (ez * t2 - fz * t1) ** 2)
    sum[2] += share * Math.sqrt((fx * s1 - ex * s2) ** 2 + (fy * s1 - ey * s2) ** 2 + (fz * s1 - ez * s2) ** 2)
  }
  for (let v = 0; v < regions.length; v++) {
    const sum = sums.get(regions[v])
    if (!sum) continue
    t[v * 2] *= sum[1] / sum[0]
    t[v * 2 + 1] *= sum[2] / sum[0]
  }
}

/** Closes small slits in the cloth. Some patterns come with fashionable rips, which this wardrobe leaves out. */
export function mendRips(sheet: Sheet, region: string, longest = 0.32): void {
  const { indices, positions: p, regions } = sheet
  const n = regions.length
  const next = new Map<number, number>()
  const seen = new Set<number>()
  for (let i = 0; i < indices.length; i++) seen.add(indices[i] * n + indices[i - (i % 3) + ((i + 1) % 3)])
  for (const e of seen) {
    const [a, b] = [Math.floor(e / n), e % n]
    if (regions[a] === region && !seen.has(b * n + a)) next.set(b, a)
  }
  const patch: number[] = []
  const done = new Set<number>()
  const gap = (a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])
  for (const start of next.keys()) {
    if (done.has(start)) continue
    const loop: number[] = []
    let length = 0
    let v: number | undefined = start
    while (v !== undefined && !done.has(v)) {
      done.add(v)
      loop.push(v)
      const to = next.get(v)
      if (to !== undefined) length += gap(v, to)
      v = to
    }
    if (v !== start || loop.length < 4 || length > longest) continue
    // the slit is sewn up like a zip, starting from its corner
    const m = loop.length
    let turn = 0
    let best = Infinity
    for (let s = 0; s < m; s++) {
      let sum = 0
      for (let i = 0; i < m / 2; i++) sum += gap(loop[(s + i) % m], loop[(s + m - 1 - i) % m])
      if (sum < best) [best, turn] = [sum, s]
    }
    const at = (i: number) => loop[(turn + i) % m]
    for (let i = 0, j = m - 1; j - i > 1; ) {
      patch.push(at(i), at(i + 1), at(j))
      i++
      if (j - i > 1) {
        patch.push(at(i), at(j - 1), at(j))
        j--
      }
    }
  }
  sheet.indices = Uint32Array.from([...indices, ...patch])
}
