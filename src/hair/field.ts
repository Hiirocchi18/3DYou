/**
 * Signed distance to head, neck, shoulders and torso on a regular grid. Growing, grooming and moving hair ask it
 * how far a point is from the skin and which way leads out.
 */
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { closestOnTriangle, triangulate } from '@/core/mesh'
import type { Vec3 } from '@/core/vec'

const STEP = 0.008
const BAND = 2

export class BodyField {
  readonly origin: Vec3
  readonly size: Vec3
  readonly step: number
  /** Metres, negative inside. */
  readonly distance: Float32Array

  private constructor(origin: Vec3, size: Vec3, step: number, distance: Float32Array) {
    this.origin = origin
    this.size = size
    this.step = step
    this.distance = distance
  }

  /** Gives a grid that has come from a worker its methods back. */
  static from(grid: Pick<BodyField, 'origin' | 'size' | 'step' | 'distance'>): BodyField {
    return new BodyField(grid.origin, grid.size, grid.step, grid.distance)
  }

  /** `positions` are base vertices in any space with y roughly up; `up` is the height of the head's top there. */
  static build(model: BodyModel, positions: ArrayLike<number>, options: { below?: number; step?: number } = {}): BodyField {
    const step = options.step ?? STEP
    const top: Vec3 = [positions[881 * 3], positions[881 * 3 + 1], positions[881 * 3 + 2]]
    const lo: Vec3 = [top[0] - 0.34, top[1] - (options.below ?? 0.85), top[2] - 0.34]
    const hi: Vec3 = [top[0] + 0.34, top[1] + 0.16, top[2] + 0.36]
    const size = lo.map((v, c) => Math.ceil((hi[c] - v) / step) + 1) as Vec3
    const [nx, ny, nz] = size
    const total = nx * ny * nz
    const near = new Float32Array(total * 3)
    const best = new Float32Array(total).fill(Infinity)
    const facing = new Float32Array(total)
    const all = triangulate(model.quads)
    const hit = [0, 0, 0]
    const at = (v: number, c: number) => (positions[v * 3 + c] - lo[c]) / step
    for (let t = 0; t < all.length; t += 3) {
      const [a, b, c] = [all[t], all[t + 1], all[t + 2]]
      if (a >= SKIN_VERTS) continue
      if (at(a, 1) < -BAND - 8 || Math.min(at(a, 0), at(b, 0), at(c, 0)) > nx + BAND || Math.max(at(a, 0), at(b, 0), at(c, 0)) < -BAND) continue
      const p = [a, b, c].map((v) => [at(v, 0), at(v, 1), at(v, 2)])
      const u = [0, 1, 2].map((k) => p[1][k] - p[0][k])
      const w = [0, 1, 2].map((k) => p[2][k] - p[0][k])
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
      const l = Math.hypot(n[0], n[1], n[2])
      if (l < 1e-9) continue
      const range = [0, 1, 2].map((k) => [Math.max(0, Math.ceil(Math.min(p[0][k], p[1][k], p[2][k]) - BAND)), Math.min(size[k] - 1, Math.floor(Math.max(p[0][k], p[1][k], p[2][k]) + BAND))])
      for (let z = range[2][0]; z <= range[2][1]; z++)
        for (let y = range[1][0]; y <= range[1][1]; y++)
          for (let x = range[0][0]; x <= range[0][1]; x++) {
            // far from the plane of the triangle means far from the triangle
            const plane = ((x - p[0][0]) * n[0] + (y - p[0][1]) * n[1] + (z - p[0][2]) * n[2]) / l
            if (Math.abs(plane) > BAND) continue
            const i = x + nx * (y + ny * z)
            if (plane * plane > best[i] + 1e-5) continue
            const d = closestOnTriangle(x, y, z, p[0][0], p[0][1], p[0][2], p[1][0], p[1][1], p[1][2], p[2][0], p[2][1], p[2][2], hit)
            if (d < best[i] - 1e-6 || (d < best[i] + 1e-6 && Math.abs(plane) > Math.abs(facing[i]))) {
              best[i] = d
              for (let k = 0; k < 3; k++) near[i * 3 + k] = p[0][k] * hit[0] + p[1][k] * hit[1] + p[2][k] * hit[2]
              facing[i] = plane
            }
          }
    }
    sweep(size, near, best, facing)
    openAir(size, best, facing)
    const distance = new Float32Array(total)
    for (let i = 0; i < total; i++) distance[i] = (facing[i] < 0 ? -1 : 1) * Math.sqrt(best[i]) * step
    return new BodyField(lo, size, step, distance)
  }

  /** Distance at a point. Outside the grid the nearest cell answers. */
  at(x: number, y: number, z: number): number {
    const { origin, size, step, distance } = this
    const [nx, ny, nz] = size
    const fx = Math.min(nx - 1.001, Math.max(0, (x - origin[0]) / step))
    const fy = Math.min(ny - 1.001, Math.max(0, (y - origin[1]) / step))
    const fz = Math.min(nz - 1.001, Math.max(0, (z - origin[2]) / step))
    const ix = fx | 0
    const iy = fy | 0
    const iz = fz | 0
    const tx = fx - ix
    const ty = fy - iy
    const tz = fz - iz
    const i = ix + nx * (iy + ny * iz)
    const j = i + nx * ny
    const a = distance[i] + (distance[i + 1] - distance[i]) * tx
    const b = distance[i + nx] + (distance[i + nx + 1] - distance[i + nx]) * tx
    const c = distance[j] + (distance[j + 1] - distance[j]) * tx
    const d = distance[j + nx] + (distance[j + nx + 1] - distance[j + nx]) * tx
    const e = a + (b - a) * ty
    return e + (c + (d - c) * ty - e) * tz
  }

  /** Unit direction away from the skin. */
  away(x: number, y: number, z: number, out: Vec3): Vec3 {
    const e = this.step
    const gx = this.at(x + e, y, z) - this.at(x - e, y, z)
    const gy = this.at(x, y + e, z) - this.at(x, y - e, z)
    const gz = this.at(x, y, z + e) - this.at(x, y, z - e)
    const l = Math.hypot(gx, gy, gz) || 1
    out[0] = gx / l
    out[1] = gy / l
    out[2] = gz / l
    return out
  }

  /**
   * The same for hair that hangs on the back: it moves straight backwards, so that it does not come out beside the body when
   * the body stands differently. Hair before the `ridge` of the shoulders (a depth at rest) hangs in front and stays there.
   */
  pushBack(p: Float32Array, i: number, margin: number, ridge = Infinity): void {
    if (this.at(p[i], p[i + 1], p[i + 2]) >= margin) return
    if (p[i + 2] > ridge) {
      this.push(p, i, margin)
      return
    }
    this.away(p[i], p[i + 1], p[i + 2], SCRATCH)
    if (SCRATCH[2] < 0.1) {
      const z = p[i + 2]
      for (let k = 0; k < 14; k++) {
        p[i + 2] -= Math.max(0.001, margin - this.at(p[i], p[i + 1], p[i + 2]))
        if (this.at(p[i], p[i + 1], p[i + 2]) >= margin && z - p[i + 2] < 0.12) return
      }
      p[i + 2] = z
    }
    this.push(p, i, margin)
  }

  /** Moves a point on the side that is seen from a direction out towards there. False when it lies on another side, or too deep. */
  pushTowards(p: Float32Array, i: number, margin: number, way: Vec3): boolean {
    let d = this.at(p[i], p[i + 1], p[i + 2])
    if (d >= margin) return true
    const n = this.away(p[i], p[i + 1], p[i + 2], SCRATCH)
    if (n[0] * way[0] + n[1] * way[1] + n[2] * way[2] < 0.05) return false
    let far = 0
    for (let k = 0; k < 24 && d < margin; k++) {
      far += Math.max(0.002, margin - d)
      if (far > 0.1) return false
      d = this.at(p[i] + way[0] * far, p[i + 1] + way[1] * far, p[i + 2] + way[2] * far)
    }
    for (let c = 0; c < 3; c++) p[i + c] += way[c] * far
    return d >= margin
  }

  /** Moves a point out until it is at least `margin` away from the skin. Returns how far it moved. */
  push(p: Float32Array, i: number, margin: number): number {
    let moved = 0
    for (let k = 0; k < 3; k++) {
      const d = this.at(p[i], p[i + 1], p[i + 2])
      if (d >= margin) break
      const n = this.away(p[i], p[i + 1], p[i + 2], SCRATCH)
      const s = margin - d + 1e-4
      p[i] += n[0] * s
      p[i + 1] += n[1] * s
      p[i + 2] += n[2] * s
      moved += s
    }
    return moved
  }
}

const SCRATCH: Vec3 = [0, 0, 0]

/** Hands the closest surface point from cell to cell, forwards and backwards. */
function sweep(size: Vec3, near: Float32Array, best: Float32Array, facing: Float32Array): void {
  const [nx, ny, nz] = size
  const row = nx
  const slab = nx * ny
  const settled = BAND * BAND * 0.5
  let x = 0
  let y = 0
  let z = 0
  let i = 0
  const take = (j: number) => {
    if (best[j] === Infinity) return
    const dx = near[j * 3] - x
    const dy = near[j * 3 + 1] - y
    const dz = near[j * 3 + 2] - z
    const d = dx * dx + dy * dy + dz * dz
    if (d >= best[i]) return
    best[i] = d
    near[i * 3] = near[j * 3]
    near[i * 3 + 1] = near[j * 3 + 1]
    near[i * 3 + 2] = near[j * 3 + 2]
    facing[i] = facing[j]
  }
  for (const s of [1, -1, 1, -1]) {
    const [x0, y0, z0] = s > 0 ? [1, 1, 1] : [nx - 2, ny - 2, nz - 2]
    for (z = z0; z >= 0 && z < nz; z += s)
      for (y = y0; y >= 0 && y < ny; y += s) {
        for (x = x0; x >= 0 && x < nx; x += s) {
          i = x + row * y + slab * z
          if (best[i] < settled) continue
          take(i - s)
          take(i - s * row)
          take(i - s * slab)
          take(i - s * (1 + row + slab))
        }
        // the way back along the row reaches what lies on the other side
        for (x = s > 0 ? nx - 2 : 1; x >= 0 && x < nx; x -= s) {
          i = x + row * y + slab * z
          if (best[i] >= settled) take(i + s)
        }
      }
  }
}

/**
 * Beyond a sharp rim, such as that of an ear, the closest triangle may face either way. What the air around the body
 * reaches is outside whatever that triangle says. Air passes between two cells when the spheres that the surface
 * leaves free around them overlap; at first only wide passages count, because eyes and mouth are open.
 */
function openAir([nx, ny, nz]: Vec3, best: Float32Array, facing: Float32Array): void {
  const total = nx * ny * nz
  const free = Float32Array.from(best, Math.sqrt)
  const seen = new Uint8Array(total)
  const list = new Int32Array(total)
  let end = 0
  const steps = [1, -1, nx, -nx, nx * ny, -nx * ny]
  // the corners above the shoulders
  for (const x of [0, nx - 1]) for (const z of [0, nz - 1]) {
    const i = x + nx * (ny - 1 + ny * z)
    seen[i] = 1
    list[end++] = i
  }
  const spread = (from: number, to: number, wide: number) => {
    for (let n = from; n < to; n++) {
      const i = list[n]
      const x = i % nx
      const y = Math.floor(i / nx) % ny
      for (let k = 0; k < 6; k++) {
        if ((k === 0 && x === nx - 1) || (k === 1 && x === 0) || (k === 2 && y === ny - 1) || (k === 3 && y === 0)) continue
        const j = i + steps[k]
        if (j < 0 || j >= total || seen[j] || free[i] + free[j] < wide) continue
        seen[j] = 1
        list[end++] = j
      }
    }
  }
  for (let n = 0; n < end; ) {
    const to = end
    spread(n, to, 3)
    n = to
  }
  for (let layer = 0, from = 0; layer < 3; layer++) {
    const to = end
    spread(from, to, 1.05)
    from = to
  }
  for (let n = 0; n < end; n++) if (facing[list[n]] < 0) facing[list[n]] = 1e-3
}
