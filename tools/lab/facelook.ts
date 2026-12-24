/**
 * facelook.ts name keys... : faces without a browser, one row per person: photo | own colours, flat | own colours in simple studio light.
 * Strands are left out. OUT=file.png, W=pixels, BOX=x0,y0,x1,y1 (shares of the head crop). Needs body_<key>.bin (skin.ts makes it).
 */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { linear } from '@/bake/texels'
import { projectPoints, rasterTriangles, renderDepth } from '@/core/raster'
import { triangulate, vertexNormals } from '@/core/mesh'
import { loadBody, png, S } from './lib'
const [name, ...keys] = process.argv.slice(2), W = +(process.env.W ?? 420)
const model = await loadBody(), all = triangulate(model.quads)
const code = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055)
const Q = model.quads, U = model.uvQuads, order = [0, 1, 2, 0, 2, 3], corners: number[] = [], uvOf: number[] = []
for (let q = 0; q < Q.length / 4; q++) { const ids = [0, 1, 2, 3].map((k) => Q[q * 4 + k]); if (Math.max(...ids) >= 13380) continue; for (const k of order) { corners.push(Q[q * 4 + k]); uvOf.push(U[q * 4 + k]) } }
const rows: Uint8ClampedArray[] = [], FACE = new Set<number>(Array.from(model.faceIds as ArrayLike<number>))
for (const key of keys) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any, body = deserialize(readFileSync(`${S}/lab/body_${key}.bin`)) as any
  const view = body.head.view, cam = body.head.camera, N = view.size, map = scan.body.color
  let box = (process.env.BOX ?? '').split(',').map(Number)
  if (box.length < 4) {
    let [a, b, c, d] = [N, N, 0, 0]
    const p = projectPoints(cam, body.own.posed)
    for (const v of FACE) { const x = p[v * 3], y = p[v * 3 + 1]; a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y) }
    const m = Math.max(c - a, d - b) * 0.62, cx = (a + c) / 2, cy = (b + d) / 2
    box = [(cx - m) / N, (cy - m) / N, (cx + m) / N, (cy + m) / N]
  }
  if (process.env.ZOOM) { const [cx, cy, part] = process.env.ZOOM.split(',').map(Number), side = box[2] - box[0]; box = [box[0] + side * (cx - part / 2), box[1] + side * (cy - part / 2), box[0] + side * (cx + part / 2), box[1] + side * (cy + part / 2)] }
  const k = W / ((box[2] - box[0]) * N), small = { width: W, height: W, focal: cam.focal * k, cx: (cam.cx - box[0] * N) * k, cy: (cam.cy - box[1] * N) * k }
  const posed = body.own.posed as Float32Array, pts = projectPoints(small as any, posed), nrm = vertexNormals(posed, all)
  const soup = new Float32Array(corners.length * 3); corners.forEach((v, i) => { for (let c = 0; c < 3; c++) soup[i * 3 + c] = pts[v * 3 + c] })
  const list = Uint32Array.from(corners, (_, i) => i), { triangle } = renderDepth(soup, list, W, W)
  const out = new Uint8ClampedArray(W * 3 * W * 3)
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const o = (y * W * 3 + x) * 3, X = Math.min(N - 1, Math.max(0, Math.floor(box[0] * N + (x + 0.5) / k))), Y = Math.min(N - 1, Math.max(0, Math.floor(box[1] * N + (y + 0.5) / k)))
    for (let c = 0; c < 3; c++) { const v = view.image.data[(Y * N + X) * 4 + c]; out[o + c] = v; out[o + W * 3 + c] = v * 0.25 + 150; out[o + W * 6 + c] = v * 0.25 + 150 } }
  rasterTriangles(soup, 3, list, W, W, (pixel, t, b0, b1, b2) => {
    if (triangle[pixel] !== t) return
    const b = [b0, b1, b2]; let u = 0, v = 0; const n = [0, 0, 0]
    for (let q = 0; q < 3; q++) { const id = uvOf[t * 3 + q], at = corners[t * 3 + q]; u += b[q] * model.uvs[id * 2]; v += b[q] * model.uvs[id * 2 + 1]; for (let c = 0; c < 3; c++) n[c] += b[q] * nrm[at * 3 + c] }
    const l = Math.hypot(...n) || 1, X = Math.min(map.width - 1, Math.max(0, Math.floor(u * map.width))), Y = Math.min(map.height - 1, Math.max(0, Math.floor((1 - v) * map.height))), o = (Y * map.width + X) * 4
    const lit = 0.42 + 0.13 * (n[1] / l) + 0.62 * Math.max(0, (0.45 * n[0] + 0.5 * n[1] + 0.74 * n[2]) / l), at = (((pixel / W) | 0) * W * 3 + (pixel % W)) * 3
    for (let c = 0; c < 3; c++) { out[at + W * 3 + c] = map.data[o + c]; out[at + W * 6 + c] = code(linear[map.data[o + c]] * lit * 1.25) }
  })
  rows.push(out)
}
const whole = new Uint8ClampedArray(W * 3 * W * 3 * rows.length); rows.forEach((r, i) => whole.set(r, i * r.length))
png(process.env.OUT ?? `${S}/lab/facelook.png`, W * 3, W * rows.length, whole)
