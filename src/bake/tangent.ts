/** Turning measured normals into normal maps that three.js reads back exactly (it derives frames from UV gradients). */

/** Gradients of u and v over every triangle, six numbers each, in the space of the points. */
export function uvGradients(points: ArrayLike<number>, pointTris: ArrayLike<number>, uvs: ArrayLike<number>, tris: ArrayLike<number>): Float32Array {
  const out = new Float32Array(tris.length * 2)
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [pointTris[t] * 3, pointTris[t + 1] * 3, pointTris[t + 2] * 3]
    const [i, j, k] = [tris[t] * 2, tris[t + 1] * 2, tris[t + 2] * 2]
    const e = [points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2]]
    const f = [points[c] - points[a], points[c + 1] - points[a + 1], points[c + 2] - points[a + 2]]
    const ee = e[0] * e[0] + e[1] * e[1] + e[2] * e[2]
    const ef = e[0] * f[0] + e[1] * f[1] + e[2] * f[2]
    const ff = f[0] * f[0] + f[1] * f[1] + f[2] * f[2]
    const det = ee * ff - ef * ef
    if (!(det > 1e-18)) continue
    for (let q = 0; q < 2; q++) {
      const d1 = uvs[j + q] - uvs[i + q]
      const d2 = uvs[k + q] - uvs[i + q]
      const s = (ff * d1 - ef * d2) / det
      const r = (ee * d2 - ef * d1) / det
      for (let x = 0; x < 3; x++) out[t * 2 + q * 3 + x] = s * e[x] + r * f[x]
    }
  }
  return out
}

/**
 * Map entry (x, y, z) for which a surface with normal n and the given UV gradients shows the normal m.
 * Follows perturbNormal2Arb of three.js: the longer gradient has length one.
 */
export function encodeNormal(g: Float32Array, at: number, nx: number, ny: number, nz: number, mx: number, my: number, mz: number, out: Float64Array): void {
  const un = g[at] * nx + g[at + 1] * ny + g[at + 2] * nz
  const vn = g[at + 3] * nx + g[at + 4] * ny + g[at + 5] * nz
  let tx = g[at] - un * nx
  let ty = g[at + 1] - un * ny
  let tz = g[at + 2] - un * nz
  let bx = g[at + 3] - vn * nx
  let by = g[at + 4] - vn * ny
  let bz = g[at + 5] - vn * nz
  const scale = 1 / Math.sqrt(Math.max(tx * tx + ty * ty + tz * tz, bx * bx + by * by + bz * bz, 1e-12))
  tx *= scale
  ty *= scale
  tz *= scale
  bx *= scale
  by *= scale
  bz *= scale
  const tt = tx * tx + ty * ty + tz * tz
  const bb = bx * bx + by * by + bz * bz
  const tb = tx * bx + ty * by + tz * bz
  const tm = tx * mx + ty * my + tz * mz
  const bm = bx * mx + by * my + bz * mz
  const det = Math.max(1e-6, tt * bb - tb * tb)
  out[0] = (bb * tm - tb * bm) / det
  out[1] = (tt * bm - tb * tm) / det
  out[2] = nx * mx + ny * my + nz * mz
  const l = Math.hypot(out[0], out[1], out[2]) || 1
  for (let c = 0; c < 3; c++) out[c] /= l
}
