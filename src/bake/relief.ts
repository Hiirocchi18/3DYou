/** Normal maps with the folds that are finer than the mesh. */
import { rgba, type Rgba } from '@/core/image'
import { rasterTriangles } from '@/core/raster'
import type { ClothesBake } from './clothes'
import type { Cut } from './cuts'
import { pick, type Sample } from './sample'
import { grow } from './skin'
import { encodeNormal, uvGradients } from './tangent'
import { cellAt } from './unroll'

/** Folds of another place come along weakly: many of them side by side look like dents. */
export const weak = (slope: number) => 0.06 * Math.tanh((0.3 * slope) / 0.06)

export function reliefMap({ shell, unrolled, looks }: ClothesBake, cuts: Cut[], mine: number[], triangles: Uint32Array, uv: Float32Array, points: Float32Array, normals: Float32Array, width: number, height: number, owner: number[]): Rgba {
  const { corners } = unrolled
  const { partOf } = shell
  const T = shell.triangles
  const out = rgba(width, height)
  out.data.fill(255)
  for (let i = 0; i < out.data.length; i += 4) out.data[i] = out.data[i + 1] = 128
  const pointTris = Uint32Array.from(triangles, (i) => owner[i])
  const gradients = uvGradients(points, pointTris, uv, triangles)
  // the direction in which columns grow, per triangle
  const around = new Float32Array(mine.length * 3)
  mine.forEach((t, n) => {
    const [a, b, c] = [T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3]
    const o = t * 6
    const [dc1, dr1, dc2, dr2] = [corners[o + 2] - corners[o], corners[o + 3] - corners[o + 1], corners[o + 4] - corners[o], corners[o + 5] - corners[o + 1]]
    const det = dc1 * dr2 - dc2 * dr1
    if (Math.abs(det) < 1e-9) return
    for (let k = 0; k < 3; k++) around[n * 3 + k] = ((points[b + k] - points[a + k]) * dr2 - (points[c + k] - points[a + k]) * dr1) / det
  })
  const covered = new Uint8Array(width * height)
  const got: Sample = { x: 0, y: 0, lit: [1, 1, 1], around: 0, along: 0 }
  const code = new Float64Array(3)
  const place = uv.map((x, i) => (i % 2 ? (1 - x) * height : x * width))
  rasterTriangles(place, 2, triangles, width, height, (pixel, n, b0, b1, b2) => {
    const t = mine[n]
    const part = partOf[t]
    const { fill } = cuts[part]
    const c = b0 * corners[t * 6] + b1 * corners[t * 6 + 2] + b2 * corners[t * 6 + 4]
    const r = b0 * corners[t * 6 + 1] + b1 * corners[t * 6 + 3] + b2 * corners[t * 6 + 5]
    const i = cellAt(looks[part].roll, c, r)
    covered[pixel] = 1
    if (fill.share[i] < 0) return
    let s = 0
    let q = 0
    let weight = 0
    for (const second of [0, 1] as const) {
      const share = second ? 1 - fill.share[i] : fill.share[i]
      if (share <= 0) continue
      if (!pick(looks[fill.other[i] ? fill.other[i] - 1 : part], fill, i, second, c - Math.floor(c) - 0.5, r - Math.floor(r) - 0.5, got)) continue
      const there = second ? fill.r2[i] * looks[part].roll.columns + fill.c2[i] : fill.r1[i] * looks[part].roll.columns + fill.c1[i]
      const itself = !fill.other[i] && Math.abs(there - i) < 2
      s += share * (itself ? got.around : weak(got.around))
      q += share * (itself ? got.along : weak(got.along))
      weight += share
    }
    if (!weight) return
    s /= weight
    q /= weight
    const [a, b, d] = [T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3]
    let nx = b0 * normals[a] + b1 * normals[b] + b2 * normals[d]
    let ny = b0 * normals[a + 1] + b1 * normals[b + 1] + b2 * normals[d + 1]
    let nz = b0 * normals[a + 2] + b1 * normals[b + 2] + b2 * normals[d + 2]
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l
    ny /= l
    nz /= l
    let ax = around[n * 3]
    let ay = around[n * 3 + 1]
    let az = around[n * 3 + 2]
    const an = ax * nx + ay * ny + az * nz
    ax -= an * nx
    ay -= an * ny
    az -= an * nz
    const al = Math.hypot(ax, ay, az)
    if (al < 1e-9) return
    ax /= al
    ay /= al
    az /= al
    let mx = nx + s * ax + q * (ay * nz - az * ny)
    let my = ny + s * ay + q * (az * nx - ax * nz)
    let mz = nz + s * az + q * (ax * ny - ay * nx)
    const ml = Math.hypot(mx, my, mz)
    mx /= ml
    my /= ml
    mz /= ml
    encodeNormal(gradients, n * 6, nx, ny, nz, mx, my, mz, code)
    for (let k = 0; k < 3; k++) out.data[pixel * 4 + k] = Math.round(127.5 * code[k] + 127.5)
  })
  grow(out, covered, 4)
  return out
}
