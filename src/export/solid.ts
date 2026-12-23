/**
 * One closed body for 3D printing. An avatar is a pile of open surfaces that run through each other, which no
 * printer can fill. Here all of them are measured into a grid; everything that cannot be reached from outside
 * counts as inside, and a new surface is drawn around it. Gaps of about a centimetre, such as those between
 * sleeve and arm, are closed, and thin cloth gets the thickness of about two cells.
 */
import type { Vec3 } from '@/core/vec'

export interface Surface {
  positions: Float32Array
  indices: Uint32Array
}

export interface SolidOptions {
  /** Size of a grid cell in metres. Grows when the grid would get too large. */
  cell?: number
  check?: () => void
  onProgress?: (share: number) => void
}

/** Cells in the grid at most: one byte of distance and one of state each. */
const MOST = 70_000_000
/** Farthest distance that is stored, in cells. */
const FAR = 4
/** Openings narrower than twice this many cells are closed. */
const SEAL = 2.3
/** Distance of the new surface from the old ones, in cells. Less than 0.87 would let holes through. */
const SKIN = 0.9

const OUTSIDE = 1

export function solid(parts: readonly Surface[], { cell = 0.003, check = () => undefined, onProgress = () => undefined }: SolidOptions = {}): Surface {
  const low: Vec3 = [Infinity, Infinity, Infinity]
  const high: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const { positions } of parts)
    for (let i = 0; i < positions.length; i++) {
      low[i % 3] = Math.min(low[i % 3], positions[i])
      high[i % 3] = Math.max(high[i % 3], positions[i])
    }
  if (!(high[0] > low[0])) throw new Error('There is nothing to print')
  const size = low.map((l, c) => high[c] - l)
  const margin = FAR + 2
  let h = cell
  const cells = () => size.map((s) => Math.ceil(s / h) + margin * 2 + 1)
  while (cells().reduce((a, b) => a * b, 1) > MOST) h *= 1.05
  const [nx, ny, nz] = cells()
  const origin = low.map((l) => l - margin * h)
  const slice = nx * ny
  const total = slice * nz

  // --- distance to the nearest surface, near surfaces only ---
  const near = new Uint8Array(total).fill(255)
  const scale = 254 / FAR
  const all = parts.reduce((n, p) => n + p.indices.length / 3, 0)
  let done = 0
  for (const { positions, indices } of parts)
    for (let t = 0; t < indices.length; t += 3) {
      if (++done % 8192 === 0) {
        check()
        onProgress((done / all) * 0.7)
      }
      splat(positions, indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3)
    }

  function splat(p: Float32Array, a: number, b: number, c: number): void {
    const [ax, ay, az] = [(p[a] - origin[0]) / h, (p[a + 1] - origin[1]) / h, (p[a + 2] - origin[2]) / h]
    const [bx, by, bz] = [(p[b] - origin[0]) / h, (p[b + 1] - origin[1]) / h, (p[b + 2] - origin[2]) / h]
    const [cx, cy, cz] = [(p[c] - origin[0]) / h, (p[c + 1] - origin[1]) / h, (p[c + 2] - origin[2]) / h]
    const reach = SEAL + 0.8
    const x0 = Math.ceil(Math.min(ax, bx, cx) - reach), x1 = Math.floor(Math.max(ax, bx, cx) + reach)
    const y0 = Math.ceil(Math.min(ay, by, cy) - reach), y1 = Math.floor(Math.max(ay, by, cy) + reach)
    const z0 = Math.ceil(Math.min(az, bz, cz) - reach), z1 = Math.floor(Math.max(az, bz, cz) + reach)
    const abx = bx - ax, aby = by - ay, abz = bz - az
    const acx = cx - ax, acy = cy - ay, acz = cz - az
    for (let z = z0; z <= z1; z++)
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          // closest point of a triangle by its regions
          const px = x - ax, py = y - ay, pz = z - az
          const d1 = abx * px + aby * py + abz * pz
          const d2 = acx * px + acy * py + acz * pz
          let u = 0
          let v = 0
          if (d1 > 0 || d2 > 0) {
            const qx = x - bx, qy = y - by, qz = z - bz
            const d3 = abx * qx + aby * qy + abz * qz
            const d4 = acx * qx + acy * qy + acz * qz
            const rx = x - cx, ry = y - cy, rz = z - cz
            const d5 = abx * rx + aby * ry + abz * rz
            const d6 = acx * rx + acy * ry + acz * rz
            const vc = d1 * d4 - d3 * d2
            const vb = d5 * d2 - d1 * d6
            const va = d3 * d6 - d5 * d4
            if (d3 >= 0 && d4 <= d3) u = 1
            else if (d6 >= 0 && d5 <= d6) v = 1
            else if (vc <= 0 && d1 >= 0 && d3 <= 0) u = d1 / (d1 - d3 || 1)
            else if (vb <= 0 && d2 >= 0 && d6 <= 0) v = d2 / (d2 - d6 || 1)
            else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              v = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1)
              u = 1 - v
            } else {
              const sum = va + vb + vc || 1
              u = vb / sum
              v = vc / sum
            }
          }
          const dx = px - abx * u - acx * v
          const dy = py - aby * u - acy * v
          const dz = pz - abz * u - acz * v
          const value = Math.sqrt(dx * dx + dy * dy + dz * dz) * scale
          const at = x + nx * (y + ny * z)
          if (value < near[at]) near[at] = value
        }
  }

  // --- what can be reached from outside through openings that are not narrow ---
  const state = new Uint8Array(total)
  const steps = [1, -1, nx, -nx, slice, -slice]
  let front = new Int32Array(1 << 20)
  let next = new Int32Array(1 << 20)
  let count = 1
  state[0] = OUTSIDE
  const spread = (from: number, limit: number): number => {
    let found = 0
    for (let i = 0; i < from; i++) {
      const at = front[i]
      const x = at % nx
      for (let k = 0; k < 6; k++) {
        const to = at + steps[k]
        if (to < 0 || to >= total || state[to] || near[to] <= limit) continue
        if ((k === 0 && x === nx - 1) || (k === 1 && x === 0)) continue
        // the top and bottom rows of neighbouring slices touch only in memory
        if ((k === 2 || k === 3) && Math.floor(to / slice) !== Math.floor(at / slice)) continue
        state[to] = OUTSIDE
        if (found === next.length) {
          const grown = new Int32Array(next.length * 2)
          grown.set(next)
          next = grown
        }
        next[found++] = to
      }
    }
    ;[front, next] = [next, front]
    return found
  }
  while (count) {
    check()
    count = spread(count, SEAL * scale)
  }
  onProgress(0.8)
  // the closed openings took a rim off everything: give it back
  const rim: number[] = []
  for (let i = slice; i < total - slice; i++) if (state[i] && near[i] < 255) rim.push(i)
  if (front.length < rim.length) front = new Int32Array(rim.length)
  front.set(rim)
  count = rim.length
  for (let i = 0; i < Math.ceil((SEAL - SKIN) * 1.75) && count; i++) count = spread(count, SKIN * scale)
  check()
  untangle(state, [1, nx, slice], total)
  onProgress(0.85)

  // --- surface: one vertex per cell on the border, one quad per crossed edge ---
  // positive outside, never zero
  const value = (i: number) => {
    const d = near[i] / scale - SKIN
    return state[i] ? Math.max(d, 0.02) : near[i] <= SKIN * scale ? Math.min(d, -0.02) : -0.5
  }
  const vertex = new Map<number, number>()
  const positions: number[] = []
  const indices: number[] = []
  const corner = [0, 1, nx, nx + 1, slice, slice + 1, slice + nx, slice + nx + 1]
  const v = new Float64Array(8)
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]
  const place = (at: number): number => {
    const known = vertex.get(at)
    if (known !== undefined) return known
    for (let k = 0; k < 8; k++) v[k] = value(at + corner[k])
    let [x, y, z, n] = [0, 0, 0, 0]
    for (const [a, b] of edges) {
      if (v[a] > 0 === v[b] > 0) continue
      const t = v[a] / (v[a] - v[b])
      x += (a & 1) + ((b & 1) - (a & 1)) * t
      y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t
      z += (a >> 2) + ((b >> 2) - (a >> 2)) * t
      n++
    }
    const i = positions.length / 3
    vertex.set(at, i)
    positions.push(origin[0] + ((at % nx) + x / n) * h, origin[1] + ((Math.floor(at / nx) % ny) + y / n) * h, origin[2] + (Math.floor(at / slice) + z / n) * h)
    return i
  }
  for (let z = 1; z < nz - 1; z++) {
    if (z % 16 === 0) check()
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const at = x + nx * (y + ny * z)
        const out = state[at]
        for (let axis = 0; axis < 3; axis++) {
          const step = axis === 0 ? 1 : axis === 1 ? nx : slice
          if (state[at + step] === out) continue
          const [s, t] = axis === 0 ? [nx, slice] : axis === 1 ? [slice, 1] : [1, nx]
          const [a, b, c, d] = [place(at - s - t), place(at - t), place(at), place(at - s)]
          // counterclockwise seen from outside
          if (out) indices.push(a, c, b, a, d, c)
          else indices.push(a, b, c, a, c, d)
        }
      }
  }
  onProgress(0.95)
  return split({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices) })
}

/**
 * Two bodies that touch only along an edge of the grid would share that edge between four triangles, which printers
 * cannot make sense of. One of the empty cells beside such an edge is filled.
 */
function untangle(state: Uint8Array, steps: readonly number[], total: number): void {
  const pairs = [[steps[0], steps[1]], [steps[1], steps[2]], [steps[0], steps[2]]]
  for (let round = 0, changed = true; changed && round < 8; round++) {
    changed = false
    for (const [s, t] of pairs)
      for (let i = 0, end = total - s - t; i < end; i++) {
        const a = state[i]
        if (a !== state[i + s + t] || a === state[i + s] || a === state[i + t]) continue
        state[a ? i : i + s] = 0
        changed = true
      }
  }
}

/** Parts that touch in a single point share its vertex. Every fan of triangles gets one of its own. */
function split({ positions, indices }: Surface): Surface {
  const n = positions.length / 3
  const start = new Uint32Array(n + 1)
  for (const v of indices) start[v + 1]++
  for (let v = 0; v < n; v++) start[v + 1] += start[v]
  const fill = start.slice()
  const corners = new Uint32Array(indices.length)
  indices.forEach((v, i) => (corners[fill[v]++] = i))
  const extra: number[] = []
  const out = indices.slice()
  for (let v = 0; v < n; v++) {
    const list = Array.from(corners.subarray(start[v], start[v + 1]))
    // edges leave the vertex to the next corner and come back from the previous one
    const leave = new Map<number, number[]>()
    for (const i of list) {
      const next = indices[i - (i % 3) + ((i + 1) % 3)]
      leave.set(next, [...(leave.get(next) ?? []), i])
    }
    const open = new Set(list)
    let fans = 0
    while (open.size) {
      let i: number | undefined = open.values().next().value as number
      const id = fans ? n + extra.length / 3 : v
      if (fans++) extra.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
      while (i !== undefined && open.has(i)) {
        open.delete(i)
        out[i] = id
        const back: number = indices[i - (i % 3) + ((i + 2) % 3)]
        i = leave.get(back)?.find((k) => open.has(k))
      }
    }
  }
  const all = new Float32Array(positions.length + extra.length)
  all.set(positions)
  all.set(extra, positions.length)
  return { positions: all, indices: out }
}

/** Binary STL in millimetres, standing on the plate with Z up, `height` millimetres tall. */
export function writeStl({ positions, indices }: Surface, height: number): Blob {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    low[i % 3] = Math.min(low[i % 3], positions[i])
    high[i % 3] = Math.max(high[i % 3], positions[i])
  }
  const scale = height / (high[1] - low[1])
  const count = indices.length / 3
  const out = new DataView(new ArrayBuffer(84 + count * 50))
  new TextEncoder().encode('Avatar in millimetres, Z up').forEach((c, i) => out.setUint8(i, c))
  out.setUint32(80, count, true)
  const p = new Float32Array(9)
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k] * 3
      p[k * 3] = (positions[v] - (low[0] + high[0]) / 2) * scale
      p[k * 3 + 1] = -(positions[v + 2] - (low[2] + high[2]) / 2) * scale
      p[k * 3 + 2] = (positions[v + 1] - low[1]) * scale
    }
    const [ux, uy, uz, vx, vy, vz] = [p[3] - p[0], p[4] - p[1], p[5] - p[2], p[6] - p[0], p[7] - p[1], p[8] - p[2]]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const l = Math.hypot(...n) || 1
    const o = 84 + t * 50
    for (let c = 0; c < 3; c++) out.setFloat32(o + c * 4, n[c] / l, true)
    for (let c = 0; c < 9; c++) out.setFloat32(o + 12 + c * 4, p[c], true)
  }
  return new Blob([out.buffer], { type: 'model/stl' })
}
