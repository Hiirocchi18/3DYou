/**
 * Non-rigid registration: moves the vertices of a surface so that they meet measured planes while the
 * displacement stays smooth. Every kind of evidence (surface points, outline rays, landmarks) becomes
 * a plane, so each step is one linear least-squares problem.
 */
import type { Edges } from './edges'

/** Up to three weighted vertices that together have to lie on the plane normal . x = offset. */
export class Planes {
  readonly ids: number[] = []
  readonly shares: number[] = []
  readonly normals: number[] = []
  readonly offsets: number[] = []
  /** In square metres: a vertex counts with the area it stands for. */
  readonly weights: number[] = []

  get count(): number {
    return this.offsets.length
  }

  vertex(id: number, nx: number, ny: number, nz: number, offset: number, weight: number): void {
    this.ids.push(id, id, id)
    this.shares.push(1, 0, 0)
    this.normals.push(nx, ny, nz)
    this.offsets.push(offset)
    this.weights.push(weight)
  }

  blend(ids: ArrayLike<number>, shares: ArrayLike<number>, nx: number, ny: number, nz: number, offset: number, weight: number): void {
    this.ids.push(ids[0], ids[1], ids[2])
    this.shares.push(shares[0], shares[1], shares[2])
    this.normals.push(nx, ny, nz)
    this.offsets.push(offset)
    this.weights.push(weight)
  }
}

export interface Stiffness {
  /** Waves of the displacement shorter than about six times this length (metres) are smoothed away. */
  length: number
  /** Resistance to bending relative to stretching. */
  bend?: number
}

/**
 * Displacement (xyz per vertex) that minimises
 *   sum w (n . (x + d) - offset)^2 + length^2 |grad d|^2 + bend length^4 |laplace d|^2 + anchor |d|^2
 * starting from `start`. `anchor` holds an optional pull towards zero per vertex, in square metres.
 */
export function displace(points: ArrayLike<number>, edges: Edges, planes: Planes, { length, bend = 0.3 }: Stiffness, start?: Float32Array | null, anchor?: Float32Array | null, iterations = 90): Float32Array {
  const n = points.length / 3
  const { start: first, list, area } = edges
  const stretch = length * length
  const bending = bend * length ** 4
  const count = planes.count
  const ids = Int32Array.from(planes.ids)
  const shares = Float64Array.from(planes.shares)
  const normals = Float64Array.from(planes.normals)
  const weights = Float64Array.from(planes.weights)
  const goal = new Float64Array(count)
  for (let p = 0; p < count; p++) {
    let s = planes.offsets[p]
    for (let k = 0; k < 3; k++) {
      const v = ids[p * 3 + k] * 3
      for (let c = 0; c < 3; c++) s -= shares[p * 3 + k] * normals[p * 3 + c] * points[v + c]
    }
    goal[p] = s
  }
  const lap = new Float64Array(n * 3)
  const apply = (d: Float64Array, out: Float64Array) => {
    // membrane and bending through the same difference operator
    for (let i = 0; i < n; i++)
      for (let c = 0; c < 3; c++) {
        let s = 0
        const di = d[i * 3 + c]
        for (let e = first[i]; e < first[i + 1]; e++) s += di - d[list[e] * 3 + c]
        lap[i * 3 + c] = s
      }
    for (let i = 0; i < n; i++) {
      const own = bending / area[i]
      const hold = (anchor ? anchor[i] : 0) + 1e-9
      for (let c = 0; c < 3; c++) {
        let s = 0
        const li = lap[i * 3 + c]
        if (bending > 0) for (let e = first[i]; e < first[i + 1]; e++) s += own * li - (bending / area[list[e]]) * lap[list[e] * 3 + c]
        out[i * 3 + c] = stretch * li + s + hold * d[i * 3 + c]
      }
    }
    for (let p = 0; p < count; p++) {
      let s = 0
      for (let k = 0; k < 3; k++) {
        const w = shares[p * 3 + k]
        if (w === 0) continue
        const v = ids[p * 3 + k] * 3
        s += w * (normals[p * 3] * d[v] + normals[p * 3 + 1] * d[v + 1] + normals[p * 3 + 2] * d[v + 2])
      }
      s *= weights[p]
      for (let k = 0; k < 3; k++) {
        const w = shares[p * 3 + k] * s
        if (w === 0) continue
        const v = ids[p * 3 + k] * 3
        for (let c = 0; c < 3; c++) out[v + c] += w * normals[p * 3 + c]
      }
    }
  }
  const diagonal = new Float64Array(n * 3)
  const b = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) {
    const degree = first[i + 1] - first[i]
    let own = stretch * degree + (anchor ? anchor[i] : 0) + 1e-9 + (bending / area[i]) * degree * degree
    for (let e = first[i]; e < first[i + 1]; e++) own += bending / area[list[e]]
    for (let c = 0; c < 3; c++) diagonal[i * 3 + c] = own
  }
  for (let p = 0; p < count; p++)
    for (let k = 0; k < 3; k++) {
      const w = shares[p * 3 + k]
      if (w === 0) continue
      const v = ids[p * 3 + k] * 3
      for (let c = 0; c < 3; c++) {
        diagonal[v + c] += weights[p] * w * w * normals[p * 3 + c] ** 2
        b[v + c] += weights[p] * w * goal[p] * normals[p * 3 + c]
      }
    }
  const d = start ? Float64Array.from(start) : new Float64Array(n * 3)
  const r = new Float64Array(n * 3)
  const q = new Float64Array(n * 3)
  const z = new Float64Array(n * 3)
  apply(d, q)
  let rz = 0
  for (let i = 0; i < r.length; i++) {
    r[i] = b[i] - q[i]
    z[i] = r[i] / diagonal[i]
    rz += r[i] * z[i]
  }
  const initial = rz
  for (let it = 0; it < iterations && rz > initial * 1e-8 && rz > 0; it++) {
    apply(z, q)
    let zq = 0
    for (let i = 0; i < z.length; i++) zq += z[i] * q[i]
    const alpha = rz / zq
    let next = 0
    for (let i = 0; i < d.length; i++) {
      d[i] += alpha * z[i]
      r[i] -= alpha * q[i]
      next += (r[i] * r[i]) / diagonal[i]
    }
    const beta = next / rz
    rz = next
    for (let i = 0; i < z.length; i++) z[i] = r[i] / diagonal[i] + beta * z[i]
  }
  return Float32Array.from(d)
}


/**
 * Spreads known values smoothly over a mesh: minimises sum w (v - known)^2 + length^2 |grad v|^2 +
 * pull (v - rest)^2. `weight` is 0 where nothing is known; all weights are in square metres.
 */
export function spreadValues(edges: Edges, known: ArrayLike<number>, weight: ArrayLike<number>, length: number, rest = 0, pull = 0, iterations = 200): Float32Array {
  const { start, list, area } = edges
  const n = area.length
  const stretch = length * length
  const diagonal = new Float64Array(n)
  const v = new Float64Array(n).fill(rest)
  const r = new Float64Array(n)
  const p = new Float64Array(n)
  const q = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const hold = pull * area[i] + 1e-12
    diagonal[i] = weight[i] + hold + stretch * (start[i + 1] - start[i])
    r[i] = weight[i] * (known[i] - rest)
  }
  let rz = 0
  for (let i = 0; i < n; i++) {
    p[i] = r[i] / diagonal[i]
    rz += r[i] * p[i]
  }
  const first = rz
  for (let it = 0; it < iterations && rz > first * 1e-9 && rz > 0; it++) {
    let pq = 0
    for (let i = 0; i < n; i++) {
      let s = (weight[i] + pull * area[i] + 1e-12) * p[i]
      for (let e = start[i]; e < start[i + 1]; e++) s += stretch * (p[i] - p[list[e]])
      q[i] = s
      pq += p[i] * s
    }
    const alpha = rz / pq
    let next = 0
    for (let i = 0; i < n; i++) {
      v[i] += alpha * p[i]
      r[i] -= alpha * q[i]
      next += (r[i] * r[i]) / diagonal[i]
    }
    const beta = next / rz
    rz = next
    for (let i = 0; i < n; i++) p[i] = r[i] / diagonal[i] + beta * p[i]
  }
  return Float32Array.from(v)
}
