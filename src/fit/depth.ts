import { distanceTo, plane, resizePlane, type Plane } from '@/core/image'
import type { PhotoCamera } from '@/core/raster'
import type { NormalMap } from '@/photo/types'

export interface DepthInput {
  /** Camera in the pixel grid of the normal map. */
  camera: PhotoCamera
  normals: NormalMap
  /** Pixels to solve: above 0.5. */
  mask: Plane
  /** Rough depth in metres from the fitted body, 0 where there is none. */
  prior: Plane
  /** Trust in the prior per pixel, 0 to 1. */
  trust?: Plane
  /** Where the surface may jump, 0 to 1 (see jumpMap). Everywhere when omitted. */
  jumps?: Plane
  /** Features larger than this many metres follow the prior, smaller ones follow the normals. */
  reach?: number
}

/**
 * Places where one surface may end in front of another: around depth steps of the fitted body and around
 * borders between materials. Folds elsewhere must not tear the surface apart.
 */
export function jumpMap(prior: Plane, labels: Uint8Array, step: number, radius: number): Plane {
  const { width: w, height: h } = prior
  const edges = plane(w, h)
  const compare = (i: number, j: number) => {
    const a = prior.data[i]
    const b = prior.data[j]
    if ((a > 0 && b > 0 && Math.abs(a - b) > step) || labels[i] !== labels[j]) edges.data[i] = edges.data[j] = 1
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (x + 2 < w) compare(i, i + 2)
      if (y + 2 < h) compare(i, i + 2 * w)
    }
  const far = distanceTo(edges, 0.5)
  return { width: w, height: h, data: far.data.map((d) => Math.min(1, Math.max(0, 2 - d / radius))) }
}

/**
 * Integrates surface normals to depth (metres along the view axis; 0 outside the mask).
 *
 * Works on log depth, where perspective becomes a linear equation. Every pixel is tied to its left or its
 * right neighbour, and to the upper or the lower one, whichever lies on the same surface; that choice is
 * updated from the current solution, so jumps between an arm and the chest stay sharp (bilateral normal
 * integration, Cao et al. 2022). Solved from coarse to fine with conjugate gradients.
 */
export function integrateNormals({ camera, normals, mask, prior, trust, jumps, reach = 0.16 }: DepthInput): Plane {
  const size = mask.width
  const levels: number[] = []
  for (let s = size; s >= 160; s = Math.round(s / 2)) levels.unshift(s)
  let log: Plane | null = null
  levels.forEach((s, level) => {
    const k = s / size
    const cam = { focal: camera.focal * k, cx: camera.cx * k, cy: camera.cy * k }
    const scaled = shrinkInputs({ normals, mask, prior, trust, jumps }, s)
    log = solveLevel(cam, scaled, log && resizeLog(log, s), { outer: level === 0 ? 14 : level === 1 ? 7 : 4, inner: level === 0 ? 120 : 60, reach })
  })
  const out = plane(size, size)
  for (let i = 0; i < out.data.length; i++) if (mask.data[i] > 0.5) out.data[i] = Math.exp(log!.data[i])
  return out
}

interface Level {
  size: number
  nx: Float32Array
  ny: Float32Array
  nz: Float32Array
  inside: Uint8Array
  prior: Float32Array
  trust: Float32Array
  jump: Float32Array
}

function shrinkInputs({ normals, mask, prior, trust, jumps }: Omit<DepthInput, 'camera'>, s: number): Level {
  const size = mask.width
  const n = s * s
  const step = size / s
  const out: Level = { size: s, nx: new Float32Array(n), ny: new Float32Array(n), nz: new Float32Array(n), inside: new Uint8Array(n), prior: new Float32Array(n), trust: new Float32Array(n), jump: new Float32Array(n).fill(1) }
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const i = y * s + x
      let nx = 0
      let ny = 0
      let nz = 0
      let count = 0
      let deep = 0
      let known = 0
      let sure = 0
      let jump = 0
      const y1 = Math.min(size, Math.ceil((y + 1) * step))
      const x1 = Math.min(size, Math.ceil((x + 1) * step))
      for (let v = Math.floor(y * step); v < y1; v++)
        for (let u = Math.floor(x * step); u < x1; u++) {
          const j = v * size + u
          if (mask.data[j] <= 0.5) continue
          count++
          if (jumps) jump = Math.max(jump, jumps.data[j])
          nx += normals.data[j * 3]
          ny += normals.data[j * 3 + 1]
          nz += normals.data[j * 3 + 2]
          if (prior.data[j] > 0) {
            deep += Math.log(prior.data[j])
            known++
            sure += trust ? trust.data[j] : 1
          }
        }
      if (count * 2 < step * step) continue
      const l = Math.hypot(nx, ny, nz) || 1
      out.inside[i] = 1
      if (jumps) out.jump[i] = jump
      out.nx[i] = nx / l
      out.ny[i] = ny / l
      out.nz[i] = nz / l
      if (known > 0) {
        out.prior[i] = deep / known
        out.trust[i] = Math.max(1e-6, sure / known)
      }
    }
  return out
}

/** Upsamples log depth; unknown pixels (0) do not bleed into known ones. */
function resizeLog(log: Plane, s: number): Plane {
  const known = resizePlane({ ...log, data: log.data.map((v) => (v !== 0 ? 1 : 0)) }, s, s)
  const value = resizePlane(log, s, s)
  for (let i = 0; i < value.data.length; i++) value.data[i] = known.data[i] > 0.05 ? value.data[i] / known.data[i] : 0
  return value
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, x))))

function solveLevel(cam: { focal: number; cx: number; cy: number }, level: Level, start: Plane | null, options: { outer: number; inner: number; reach: number }): Plane {
  const { size: s, inside } = level
  // compact list of pixels with their four neighbours (-1 outside)
  const at = new Int32Array(s * s).fill(-1)
  let n = 0
  for (let i = 0; i < s * s; i++) if (inside[i]) at[i] = n++
  const pixel = new Int32Array(n)
  const right = new Int32Array(n).fill(-1)
  const left = new Int32Array(n).fill(-1)
  const down = new Int32Array(n).fill(-1)
  const up = new Int32Array(n).fill(-1)
  for (let i = 0; i < s * s; i++) {
    const k = at[i]
    if (k < 0) continue
    const x = i % s
    pixel[k] = i
    if (x + 1 < s) right[k] = at[i + 1]
    if (x > 0) left[k] = at[i - 1]
    if (i + s < s * s) down[k] = at[i + s]
    if (i >= s) up[k] = at[i - s]
  }
  // slopes of log depth, and how head-on each pixel is seen
  const gx = new Float32Array(n)
  const gy = new Float32Array(n)
  const face = new Float32Array(n)
  const u = new Float64Array(n)
  const tie = new Float32Array(n)
  const goal = new Float32Array(n)
  let sum = 0
  let known = 0
  for (let k = 0; k < n; k++) {
    const i = pixel[k]
    const a = ((i % s) + 0.5 - cam.cx) / cam.focal
    const b = -(Math.floor(i / s) + 0.5 - cam.cy) / cam.focal
    // grazing pixels carry little information about slope; keep their equations finite
    const facing = Math.max(0.12, level.nz[i] - level.nx[i] * a - level.ny[i] * b)
    face[k] = facing
    gx[k] = level.nx[i] / (cam.focal * facing)
    gy[k] = -level.ny[i] / (cam.focal * facing)
    if (level.prior[i] !== 0) {
      goal[k] = level.prior[i]
      sum += level.prior[i]
      known++
    }
  }
  const mean = known ? sum / known : 1
  const metresPerPixel = Math.exp(mean) / cam.focal
  const rate = (metresPerPixel / options.reach) ** 2
  for (let k = 0; k < n; k++) {
    const i = pixel[k]
    tie[k] = level.prior[i] !== 0 ? rate * level.trust[i] : rate * 1e-4
    if (level.prior[i] === 0) goal[k] = mean
    u[k] = start && start.data[i] !== 0 ? start.data[i] : goal[k]
  }
  if (!start) spreadStart(u, level, pixel, at, s)

  const wr = new Float32Array(n)
  const wl = new Float32Array(n)
  const wd = new Float32Array(n)
  const wu = new Float32Array(n)
  const diagonal = new Float64Array(n)
  const b = new Float64Array(n)
  const r = new Float64Array(n)
  const p = new Float64Array(n)
  const q = new Float64Array(n)
  const apply = (v: Float64Array, out: Float64Array) => {
    out.fill(0)
    for (let k = 0; k < n; k++) {
      out[k] += tie[k] * v[k]
      let j = right[k]
      if (j >= 0) {
        const d = wr[k] * (v[j] - v[k])
        out[j] += d
        out[k] -= d
      }
      j = left[k]
      if (j >= 0) {
        const d = wl[k] * (v[k] - v[j])
        out[k] += d
        out[j] -= d
      }
      j = down[k]
      if (j >= 0) {
        const d = wd[k] * (v[j] - v[k])
        out[j] += d
        out[k] -= d
      }
      j = up[k]
      if (j >= 0) {
        const d = wu[k] * (v[k] - v[j])
        out[k] += d
        out[j] -= d
      }
    }
  }
  for (let outer = 0; outer < options.outer; outer++) {
    for (let k = 0; k < n; k++) {
      const f = cam.focal * face[k]
      const w = face[k] * face[k]
      const dr = right[k] >= 0 ? f * (u[right[k]] - u[k]) : NaN
      const dl = left[k] >= 0 ? f * (u[k] - u[left[k]]) : NaN
      const dd = down[k] >= 0 ? f * (u[down[k]] - u[k]) : NaN
      const du = up[k] >= 0 ? f * (u[k] - u[up[k]]) : NaN
      // a pixel belongs to the neighbour whose step is smaller
      const free = level.jump[pixel[k]]
      const toRight = Number.isNaN(dl) ? 1 : Number.isNaN(dr) ? 0 : 0.5 + free * (sigmoid(2 * (dl * dl - dr * dr)) - 0.5)
      const toDown = Number.isNaN(du) ? 1 : Number.isNaN(dd) ? 0 : 0.5 + free * (sigmoid(2 * (du * du - dd * dd)) - 0.5)
      wr[k] = w * toRight
      wl[k] = w * (1 - toRight)
      wd[k] = w * toDown
      wu[k] = w * (1 - toDown)
    }
    diagonal.fill(0)
    b.fill(0)
    for (let k = 0; k < n; k++) {
      diagonal[k] += tie[k]
      b[k] += tie[k] * goal[k]
      let j = right[k]
      if (j >= 0) {
        diagonal[k] += wr[k]
        diagonal[j] += wr[k]
        b[j] += wr[k] * gx[k]
        b[k] -= wr[k] * gx[k]
      }
      j = left[k]
      if (j >= 0) {
        diagonal[k] += wl[k]
        diagonal[j] += wl[k]
        b[k] += wl[k] * gx[k]
        b[j] -= wl[k] * gx[k]
      }
      j = down[k]
      if (j >= 0) {
        diagonal[k] += wd[k]
        diagonal[j] += wd[k]
        b[j] += wd[k] * gy[k]
        b[k] -= wd[k] * gy[k]
      }
      j = up[k]
      if (j >= 0) {
        diagonal[k] += wu[k]
        diagonal[j] += wu[k]
        b[k] += wu[k] * gy[k]
        b[j] -= wu[k] * gy[k]
      }
    }
    // conjugate gradients with a diagonal preconditioner
    apply(u, q)
    let rz = 0
    let first = 0
    for (let k = 0; k < n; k++) {
      r[k] = b[k] - q[k]
      p[k] = r[k] / diagonal[k]
      rz += r[k] * p[k]
    }
    first = rz
    for (let i = 0; i < options.inner && rz > first * 1e-7 && rz > 0; i++) {
      apply(p, q)
      let pq = 0
      for (let k = 0; k < n; k++) pq += p[k] * q[k]
      const alpha = rz / pq
      let next = 0
      for (let k = 0; k < n; k++) {
        u[k] += alpha * p[k]
        r[k] -= alpha * q[k]
        next += (r[k] * r[k]) / diagonal[k]
      }
      const beta = next / rz
      rz = next
      for (let k = 0; k < n; k++) p[k] = r[k] / diagonal[k] + beta * p[k]
    }
  }
  const out = plane(s, s)
  for (let k = 0; k < n; k++) out.data[pixel[k]] = u[k]
  return out
}

/** Pixels without a prior start from the nearest pixel that has one, not from the overall mean. */
function spreadStart(u: Float64Array, level: Level, pixel: Int32Array, at: Int32Array, s: number): void {
  const queue: number[] = []
  const done = new Uint8Array(u.length)
  for (let k = 0; k < u.length; k++)
    if (level.prior[pixel[k]] !== 0) {
      done[k] = 1
      queue.push(k)
    }
  for (let h = 0; h < queue.length; h++) {
    const i = pixel[queue[h]]
    const x = i % s
    for (const j of [x > 0 ? i - 1 : -1, x + 1 < s ? i + 1 : -1, i - s, i + s]) {
      if (j < 0 || j >= s * s) continue
      const k = at[j]
      if (k < 0 || done[k]) continue
      done[k] = 1
      u[k] = u[queue[h]]
      queue.push(k)
    }
  }
}
