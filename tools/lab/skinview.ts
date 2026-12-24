/**
 * skinview.ts out [name:]key[@part] ...: skin without a browser, in seconds: photo | in the light of the photo | own colour in even light.
 * Reads <FIT>shaped_<key>.bin and <name>_<key>.bin (name defaults to NAME or sk). part: head (default) | handl | handr | arml | armr | legs | body, SIZE=420
 */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONE } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { shade } from '@/bake/light'
import { channelsOf, ofBytes } from '@/bake/shadows'
import { samplePlane } from '@/core/image'
import { vertexNormals } from '@/core/mesh'
import { projectPoints } from '@/core/raster'
import { loadBody, png, S } from './lib'
void samplePlane
const { FIT = 'n6_', NAME = 'sk', SIZE = '420' } = process.env, W = Number(SIZE), model = await loadBody(), [out, ...jobs] = process.argv.slice(2)
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }, LIN = Float32Array.from({ length: 256 }, (_, i) => lin(i)), enc = (v: number) => { const c = Math.max(0, Math.min(1, v)); return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) }
const surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })
const { tris, pointTris, uvs } = surface as any, COLS = 3, sheet = new Uint8ClampedArray(W * COLS * W * jobs.length * 3).fill(230)
const BONES: Record<string, [number[], number]> = { head: [[BONE.head], 1.25], handl: [[BONE.hand_l], 1.5], handr: [[BONE.hand_r], 1.5], arml: [[BONE.upperarm_l, BONE.lowerarm_l, BONE.hand_l], 1.1], armr: [[BONE.upperarm_r, BONE.lowerarm_r, BONE.hand_r], 1.1], legs: [[BONE.thigh_l, BONE.thigh_r, BONE.calf_l, BONE.calf_r], 1.05], body: [[], 1.05] }
jobs.forEach((job, row) => {
  const [, name = NAME, key, part = 'head'] = job.match(/^(?:(\w+):)?(\w+?)(?:@(\w+))?$/)!
  const { body: b, light: { light } } = deserialize(readFileSync(`${S}/lab/${FIT}shaped_${key}.bin`)), { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)), { photo } = scan
  const points = surface.points(b.points), normals = vertexNormals(points, pointTris), px = projectPoints(b.camera, points), [bones, wide] = BONES[part], [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
  const box = [x0, x1, y0, y1], skinned = surface.skin
  for (let i = 0; i < surface.pointCount; i++) { let w = bones.length ? 0 : 1; for (let k = i * 4; k < i * 4 + 4; k++) if (bones.includes(skinned.bones[k])) w += skinned.weights[k]; if (w < 0.6) continue; box[0] = Math.min(box[0], px[i * 3]); box[1] = Math.max(box[1], px[i * 3]); box[2] = Math.min(box[2], px[i * 3 + 1]); box[3] = Math.max(box[3], px[i * 3 + 1]) }
  const half = (Math.max(box[1] - box[0], box[3] - box[2]) / 2) * wide, [cx, cy] = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2], k = W / (2 * half)
  const depth = new Float32Array(W * W), { color, extra, normal } = scan.body, N = color.width, rgb = [0, 0, 0], sky = [0, 0, 0]
  const put = (col: number, x: number, y: number, v: number[]) => { const o = ((row * W + y) * W * COLS + col * W + x) * 3; for (let c = 0; c < 3; c++) sheet[o + c] = v[c] }
  const scale = photo.width / b.camera.width
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const u = Math.round(((x + 0.5) / k + cx - half) * scale - 0.5), v = Math.round(((y + 0.5) / k + cy - half) * scale - 0.5); if (u < 0 || v < 0 || u >= photo.width || v >= photo.height) continue; const o = (v * photo.width + u) * 4; put(0, x, y, [photo.data[o], photo.data[o + 1], photo.data[o + 2]]) }
  const P = (v: number) => [(px[v * 3] - cx + half) * k, (px[v * 3 + 1] - cy + half) * k, -points[v * 3 + 2]]
  for (let t = 0; t < tris.length; t += 3) {
    const ids = [pointTris[t], pointTris[t + 1], pointTris[t + 2]], [A, B, C] = ids.map(P)
    const area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]); if (area >= 0) continue
    const [lx, hx, ly, hy] = [Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), Math.min(W - 1, Math.ceil(Math.max(A[0], B[0], C[0]))), Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), Math.min(W - 1, Math.ceil(Math.max(A[1], B[1], C[1])))]
    for (let y = ly; y <= hy; y++) for (let x = lx; x <= hx; x++) {
      const [qx, qy] = [x + 0.5, y + 0.5], w0 = ((B[0] - qx) * (C[1] - qy) - (B[1] - qy) * (C[0] - qx)) / area, w1 = ((C[0] - qx) * (A[1] - qy) - (C[1] - qy) * (A[0] - qx)) / area, w2 = 1 - w0 - w1
      if (w0 < 0 || w1 < 0 || w2 < 0) continue
      const near = 1 / (w0 * A[2] + w1 * B[2] + w2 * C[2]); if (near <= depth[y * W + x]) continue; depth[y * W + x] = near
      const at = (list: ArrayLike<number>, n: number, c: number, from: number[]) => w0 * list[from[0] * n + c] + w1 * list[from[1] * n + c] + w2 * list[from[2] * n + c]
      const uvOf = [tris[t], tris[t + 1], tris[t + 2]], u = Math.min(N - 1, Math.floor(at(uvs, 2, 0, uvOf) * N)), v = Math.min(N - 1, Math.floor((1 - at(uvs, 2, 1, uvOf)) * N)), o = (v * N + u) * 4
      const n = [0, 1, 2].map((c) => at(normals, 3, c, ids)), l = Math.hypot(n[0], n[1], n[2]) || 1
      shade(light, n[0] / l, n[1] / l, n[2] / l, rgb)
      const e = extra!.data, more = channelsOf(ofBytes(e[o + 2], e[o + 3], normal!.data[o + 3])), shine = (e[o] / 255) ** 2, level = Math.max(1e-3, 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2])
      put(1, x, y, [0, 1, 2].map((c) => enc(LIN[color.data[o + c]] * Math.max(0, rgb[c]) * more[c] + shine * (light[c] / level))))
      const even = 0.62 + 0.38 * Math.max(0, (0.35 * n[0] + 0.45 * n[1] + 0.82 * n[2]) / l); void sky
      put(2, x, y, [0, 1, 2].map((c) => enc(LIN[color.data[o + c]] * even * 1.25)))
    }
  }
})
png(`${S}/lab/${out}.png`, W * COLS, W * jobs.length, sheet)
console.log('drawn', out)
