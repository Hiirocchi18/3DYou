/**
 * Small dense solvers used by the photo fitting code. Matrices are row-major.
 */

/** Solves A x = b for a symmetric positive definite A. Returns null when A is not positive definite. */
export function solveSPD(a: Float64Array, b: Float64Array, n = b.length): Float64Array | null {
  const l = new Float64Array(n * n)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = a[i * n + j]
      for (let k = 0; k < j; k++) sum -= l[i * n + k] * l[j * n + k]
      if (i === j) {
        if (!(sum > 0)) return null
        l[i * n + i] = Math.sqrt(sum)
      } else {
        l[i * n + j] = sum / l[j * n + j]
      }
    }
  }
  const x = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let sum = b[i]
    for (let k = 0; k < i; k++) sum -= l[i * n + k] * x[k]
    x[i] = sum / l[i * n + i]
  }
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i]
    for (let k = i + 1; k < n; k++) sum -= l[k * n + i] * x[k]
    x[i] = sum / l[i * n + i]
  }
  return x
}

export interface BoxedLeastSquares {
  /** Row-major design matrix, rows x cols. */
  a: Float64Array
  b: Float64Array
  rows: number
  cols: number
  /** Tikhonov weight per column. */
  ridge: Float64Array
  /** Value each column is pulled towards by its ridge weight. Zero when omitted. */
  prior?: Float64Array
  lower: Float64Array
  upper: Float64Array
  /** Weight per row. One when omitted. */
  rowWeights?: Float64Array
  sweeps?: number
}

/**
 * Minimises |W(Ax - b)|^2 + sum ridge_j (x_j - prior_j)^2 inside a box, by cyclic coordinate
 * descent on the normal equations. Exact for this convex problem once the sweeps converge.
 */
export function solveBoxed(p: BoxedLeastSquares): Float64Array {
  const { a, b, rows, cols, ridge, lower, upper } = p
  const h = new Float64Array(cols * cols)
  const g = new Float64Array(cols)
  for (let r = 0; r < rows; r++) {
    const w = p.rowWeights ? p.rowWeights[r] * p.rowWeights[r] : 1
    if (w === 0) continue
    const o = r * cols
    for (let i = 0; i < cols; i++) {
      const ai = a[o + i]
      if (ai === 0) continue
      const wai = w * ai
      g[i] += wai * b[r]
      for (let j = i; j < cols; j++) h[i * cols + j] += wai * a[o + j]
    }
  }
  for (let i = 0; i < cols; i++) {
    h[i * cols + i] += ridge[i]
    g[i] += ridge[i] * (p.prior ? p.prior[i] : 0)
    for (let j = 0; j < i; j++) h[i * cols + j] = h[j * cols + i]
  }
  const x = new Float64Array(cols)
  for (let i = 0; i < cols; i++) x[i] = clamp(p.prior ? p.prior[i] : 0, lower[i], upper[i])
  const sweeps = p.sweeps ?? 200
  for (let s = 0; s < sweeps; s++) {
    let moved = 0
    for (let i = 0; i < cols; i++) {
      const d = h[i * cols + i]
      if (d <= 0) continue
      let sum = g[i]
      const o = i * cols
      for (let j = 0; j < cols; j++) if (j !== i) sum -= h[o + j] * x[j]
      const next = clamp(sum / d, lower[i], upper[i])
      moved = Math.max(moved, Math.abs(next - x[i]))
      x[i] = next
    }
    if (moved < 1e-7) break
  }
  return x
}

export interface LmOptions {
  maxIterations?: number
  /** Finite difference step per parameter. */
  steps?: ArrayLike<number>
  lower?: ArrayLike<number>
  upper?: ArrayLike<number>
  damping?: number
  /** Stops when the relative decrease of the cost is below this. */
  tolerance?: number
}

export interface LmResult {
  x: Float64Array
  cost: number
  initialCost: number
  iterations: number
}

/** Levenberg-Marquardt with a forward-difference Jacobian and box limits. */
export function levenbergMarquardt(
  residuals: (x: Float64Array, out: Float64Array) => void,
  x0: ArrayLike<number>,
  count: number,
  options: LmOptions = {},
): LmResult {
  const n = x0.length
  const lower = options.lower
  const upper = options.upper
  const limit = (v: number, i: number) => clamp(v, lower ? lower[i] : -Infinity, upper ? upper[i] : Infinity)
  let x = Float64Array.from({ length: n }, (_, i) => limit(x0[i], i))
  let r = new Float64Array(count)
  residuals(x, r)
  let cost = sumSquares(r)
  const initialCost = cost
  let lambda = options.damping ?? 1e-3
  const jac = new Float64Array(count * n)
  const probe = new Float64Array(count)
  const maxIterations = options.maxIterations ?? 40
  const tolerance = options.tolerance ?? 1e-6
  let iterations = 0
  for (; iterations < maxIterations; iterations++) {
    for (let j = 0; j < n; j++) {
      const h = options.steps ? options.steps[j] : 1e-4
      const keep = x[j]
      const forward = limit(keep + h, j)
      const step = forward - keep !== 0 ? forward - keep : limit(keep - h, j) - keep
      if (step === 0) {
        for (let i = 0; i < count; i++) jac[i * n + j] = 0
        continue
      }
      x[j] = keep + step
      residuals(x, probe)
      x[j] = keep
      for (let i = 0; i < count; i++) jac[i * n + j] = (probe[i] - r[i]) / step
    }
    const jtj = new Float64Array(n * n)
    const jtr = new Float64Array(n)
    for (let i = 0; i < count; i++) {
      const o = i * n
      for (let a = 0; a < n; a++) {
        const v = jac[o + a]
        if (v === 0) continue
        jtr[a] -= v * r[i]
        for (let b = a; b < n; b++) jtj[a * n + b] += v * jac[o + b]
      }
    }
    for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) jtj[a * n + b] = jtj[b * n + a]
    // what stands at a limit and wants to go on stays there, and the others are solved without it
    for (let a = 0; a < n; a++) {
      const stuck = (lower && x[a] <= lower[a] && jtr[a] < 0) || (upper && x[a] >= upper[a] && jtr[a] > 0)
      if (!stuck) continue
      jtr[a] = 0
      for (let b = 0; b < n; b++) if (b !== a) jtj[a * n + b] = jtj[b * n + a] = 0
    }
    let improved = false
    for (let attempt = 0; attempt < 8; attempt++) {
      const damped = jtj.slice()
      for (let a = 0; a < n; a++) damped[a * n + a] += lambda * (jtj[a * n + a] + 1e-9) + 1e-12
      const delta = solveSPD(damped, jtr, n)
      if (delta) {
        const next = Float64Array.from({ length: n }, (_, i) => limit(x[i] + delta[i], i))
        residuals(next, probe)
        const nextCost = sumSquares(probe)
        if (nextCost < cost) {
          const gain = (cost - nextCost) / Math.max(cost, 1e-12)
          x = next
          r = probe.slice()
          cost = nextCost
          lambda = Math.max(lambda * 0.3, 1e-9)
          improved = gain > tolerance
          break
        }
      }
      lambda *= 4
    }
    if (!improved) break
  }
  return { x, cost, initialCost, iterations }
}

export interface Similarity {
  /** Row-major 3x3 rotation. */
  rotation: Float64Array
  scale: number
  translation: [number, number, number]
}

/**
 * Weighted similarity that maps source points onto target points (Horn's quaternion method,
 * so the result is always a proper rotation). Points are packed xyz.
 */
export function alignPoints(source: ArrayLike<number>, target: ArrayLike<number>, weights?: ArrayLike<number>): Similarity {
  const n = source.length / 3
  let total = 0
  const cs = [0, 0, 0]
  const ct = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1
    total += w
    for (let k = 0; k < 3; k++) {
      cs[k] += w * source[i * 3 + k]
      ct[k] += w * target[i * 3 + k]
    }
  }
  for (let k = 0; k < 3; k++) {
    cs[k] /= total
    ct[k] /= total
  }
  const m = new Float64Array(9)
  let spread = 0
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1
    for (let a = 0; a < 3; a++) {
      const s = source[i * 3 + a] - cs[a]
      spread += w * s * s
      for (let b = 0; b < 3; b++) m[a * 3 + b] += w * s * (target[i * 3 + b] - ct[b])
    }
  }
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = m
  const q = dominantEigenvector4([
    xx + yy + zz, yz - zy, zx - xz, xy - yx,
    yz - zy, xx - yy - zz, xy + yx, zx + xz,
    zx - xz, xy + yx, -xx + yy - zz, yz + zy,
    xy - yx, zx + xz, yz + zy, -xx - yy + zz,
  ])
  const [w, x, y, z] = q
  const rotation = Float64Array.of(
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  )
  let dot = 0
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) dot += rotation[b * 3 + a] * m[a * 3 + b]
  const scale = spread > 0 ? dot / spread : 1
  const translation: [number, number, number] = [0, 0, 0]
  for (let r = 0; r < 3; r++) {
    translation[r] =
      ct[r] - scale * (rotation[r * 3] * cs[0] + rotation[r * 3 + 1] * cs[1] + rotation[r * 3 + 2] * cs[2])
  }
  return { rotation, scale, translation }
}

export function applySimilarity(s: Similarity, points: ArrayLike<number>, out = new Float32Array(points.length)): Float32Array {
  const { rotation: r, scale, translation: t } = s
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i]
    const y = points[i + 1]
    const z = points[i + 2]
    out[i] = scale * (r[0] * x + r[1] * y + r[2] * z) + t[0]
    out[i + 1] = scale * (r[3] * x + r[4] * y + r[5] * z) + t[1]
    out[i + 2] = scale * (r[6] * x + r[7] * y + r[8] * z) + t[2]
  }
  return out
}

/** Jacobi eigenvalue iteration for a symmetric 4x4; returns the unit vector of the largest eigenvalue. */
function dominantEigenvector4(input: number[]): [number, number, number, number] {
  const a = input.slice()
  const v = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  for (let sweep = 0; sweep < 40; sweep++) {
    let off = 0
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 4; q++) off += a[p * 4 + q] ** 2
    if (off < 1e-22) break
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 4; q++) {
        const apq = a[p * 4 + q]
        if (Math.abs(apq) < 1e-300) continue
        const theta = (a[q * 4 + q] - a[p * 4 + p]) / (2 * apq)
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1)
        const s = t * c
        for (let k = 0; k < 4; k++) {
          const kp = a[k * 4 + p]
          const kq = a[k * 4 + q]
          a[k * 4 + p] = c * kp - s * kq
          a[k * 4 + q] = s * kp + c * kq
        }
        for (let k = 0; k < 4; k++) {
          const pk = a[p * 4 + k]
          const qk = a[q * 4 + k]
          a[p * 4 + k] = c * pk - s * qk
          a[q * 4 + k] = s * pk + c * qk
          const vp = v[k * 4 + p]
          const vq = v[k * 4 + q]
          v[k * 4 + p] = c * vp - s * vq
          v[k * 4 + q] = s * vp + c * vq
        }
      }
    }
  }
  let best = 0
  for (let i = 1; i < 4; i++) if (a[i * 5] > a[best * 5]) best = i
  const e: [number, number, number, number] = [v[best], v[4 + best], v[8 + best], v[12 + best]]
  const length = Math.hypot(...e) || 1
  return [e[0] / length, e[1] / length, e[2] / length, e[3] / length]
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function smoothstep(lo: number, hi: number, v: number): number {
  if (lo === hi) return v < lo ? 0 : 1
  const t = clamp((v - lo) / (hi - lo), 0, 1)
  return t * t * (3 - 2 * t)
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function sumSquares(v: Float64Array): number {
  let s = 0
  for (let i = 0; i < v.length; i++) s += v[i] * v[i]
  return s
}
