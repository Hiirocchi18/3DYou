/**
 * skinview.ts out [name:]key[@part] ...: the skin of finished scans without a browser, in seconds.
 * Photo | in the light of the photo | own colour in even light | and for heads: front, left and right in even light.
 * Reads lab/<name>_<key>.bin (name defaults to NAME or n6). part: head (default) | eyes | handl | handr | arml | armr | legs | body. SIZE=420
 */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONE, makeRig, skinMatrices, solvePose } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { eyeOf } from '@/body/eyes'
import { shade } from '@/bake/light'
import { channelsOf, ofBytes } from '@/bake/shadows'
import { vertexNormals } from '@/core/mesh'
import { qInv, rotate, sub, type Vec3 } from '@/core/vec'
import { loadBody, png, S } from './lib'
const { NAME = 'n6', SIZE = '420' } = process.env, W = Number(SIZE), model = await loadBody(), [out, ...jobs] = process.argv.slice(2)
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), LIN = Float32Array.from({ length: 256 }, (_, i) => lin(i / 255)), enc = (v: number) => { const c = Math.max(0, Math.min(1, v)); return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) }
const surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })
const { tris, pointTris, uvs, skin, pointCount } = surface
const BONES: Record<string, [number[], number]> = { head: [[BONE.head], 1.2], eyes: [[BONE.head], 1.02], handl: [[BONE.hand_l], 1.7], handr: [[BONE.hand_r], 1.7], arml: [[BONE.upperarm_l, BONE.lowerarm_l, BONE.hand_l], 1.1], armr: [[BONE.upperarm_r, BONE.lowerarm_r, BONE.hand_r], 1.1], legs: [[BONE.thigh_l, BONE.thigh_r, BONE.calf_l, BONE.calf_r], 1.05], body: [[], 1.05] }
const heads = jobs.some((j) => !j.includes('@') || j.endsWith('@head') || j.endsWith('@eyes')), COLS = heads ? 6 : 3, sheet = new Uint8ClampedArray(W * COLS * W * jobs.length * 3).fill(200)
const skinned = (rest: Float32Array, m: Float32Array) => { const o = new Float32Array(rest.length); for (let i = 0; i < pointCount; i++) { const [x, y, z] = [rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]]; for (let k = i * 4; k < i * 4 + 4; k++) { const w = skin.weights[k]; if (!w) continue; const a = skin.bones[k] * 16; for (let c = 0; c < 3; c++) o[i * 3 + c] += w * (m[a + c] * x + m[a + 4 + c] * y + m[a + 8 + c] * z + m[a + 12 + c]) } } return o }
jobs.forEach((job, row) => {
  const [, name = NAME, key, part = 'head'] = job.match(/^(?:(\w+):)?(\w+?)(?:@(\w+))?$/)!
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)), { photo, camera, light } = scan
  const base = model.shape(scan.shape, scan.residual), rig = makeRig(model.joints(base)), face = model.express(base.slice(), scan.expression)
  const rest = surface.points(face), posed = skinned(rest, skinMatrices(rig, solvePose(rig, scan.pose))), [bones, wide] = BONES[part], back = qInv(camera.rotation)
  const balls = (['l', 'r'] as const).map((side) => eyeOf(model, face, side).centre), near = (i: number) => balls.some((b) => Math.hypot(rest[i * 3] - b[0], rest[i * 3 + 1] - b[1], rest[i * 3 + 2] - b[2]) < 0.034)
  const mine = Uint8Array.from({ length: pointCount }, (_, i) => { let w = bones.length ? 0 : 1; for (let k = i * 4; k < i * 4 + 4; k++) if (bones.includes(skin.bones[k])) w += skin.weights[k]; return w > 0.6 && (part !== 'eyes' || near(i)) ? 1 : 0 })
  const { color, extra, normal } = scan.body, N = color.width, rgb = [0, 0, 0], e = extra!.data, scale = photo.width / camera.width
  const level = Math.max(1e-3, 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2])
  const inLight = (o: number, n: number[]) => { shade(light, n[0], n[1], n[2], rgb); const more = channelsOf(ofBytes(e[o + 2], e[o + 3], normal!.data[o + 3])), shine = (e[o] / 255) ** 2; return [0, 1, 2].map((c) => enc(LIN[color.data[o + c]] * Math.max(0, rgb[c]) * more[c] + shine * (light[c] / level))) }
  const even = (o: number, n: number[], key: Vec3) => { const l = 0.55 + 0.55 * Math.max(0, n[0] * key[0] + n[1] * key[1] + n[2] * key[2]); return [0, 1, 2].map((c) => enc(LIN[color.data[o + c]] * l * 1.15)) }
  const draw = (col: number, points: Float32Array, see: (p: Vec3) => Vec3, ink: (o: number, n: number[]) => number[], frame?: (px: Float32Array) => [number, number, number]) => {
    const px = new Float32Array(points.length), normals = vertexNormals(points, pointTris); for (let i = 0; i < pointCount; i++) px.set(see([points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]), i * 3)
    const box = [Infinity, -Infinity, Infinity, -Infinity]; for (let i = 0; i < pointCount; i++) if (mine[i]) { box[0] = Math.min(box[0], px[i * 3]); box[1] = Math.max(box[1], px[i * 3]); box[2] = Math.min(box[2], px[i * 3 + 1]); box[3] = Math.max(box[3], px[i * 3 + 1]) }
    const half = (Math.max(box[1] - box[0], box[3] - box[2]) / 2) * wide, cx = (box[0] + box[1]) / 2, cy = (box[2] + box[3]) / 2, k = W / (2 * half), depth = new Float32Array(W * W).fill(Infinity); void frame
    const P = (v: number) => [(px[v * 3] - cx + half) * k, (px[v * 3 + 1] - cy + half) * k, px[v * 3 + 2]]
    for (let t = 0; t < tris.length; t += 3) {
      const [i0, i1, i2] = [pointTris[t], pointTris[t + 1], pointTris[t + 2]], [A, B, C] = [P(i0), P(i1), P(i2)], area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]); if (area >= 0) continue
      const lx = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), hx = Math.min(W - 1, Math.ceil(Math.max(A[0], B[0], C[0]))), ly = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), hy = Math.min(W - 1, Math.ceil(Math.max(A[1], B[1], C[1])))
      for (let y = ly; y <= hy; y++) for (let x = lx; x <= hx; x++) {
        const qx = x + 0.5, qy = y + 0.5, w0 = ((B[0] - qx) * (C[1] - qy) - (B[1] - qy) * (C[0] - qx)) / area, w1 = ((C[0] - qx) * (A[1] - qy) - (C[1] - qy) * (A[0] - qx)) / area, w2 = 1 - w0 - w1
        if (w0 < 0 || w1 < 0 || w2 < 0) continue
        const far = w0 * A[2] + w1 * B[2] + w2 * C[2]; if (far >= depth[y * W + x]) continue; depth[y * W + x] = far
        const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]], u = Math.min(N - 1, Math.floor((w0 * uvs[a * 2] + w1 * uvs[b * 2] + w2 * uvs[c * 2]) * N)), v = Math.min(N - 1, Math.floor((1 - (w0 * uvs[a * 2 + 1] + w1 * uvs[b * 2 + 1] + w2 * uvs[c * 2 + 1])) * N))
        const n = [0, 1, 2].map((q) => w0 * normals[i0 * 3 + q] + w1 * normals[i1 * 3 + q] + w2 * normals[i2 * 3 + q]), l = Math.hypot(n[0], n[1], n[2]) || 1, o = ((row * W + y) * W * COLS + col * W + x) * 3, v3 = ink((v * N + u) * 4, [n[0] / l, n[1] / l, n[2] / l])
        for (let q = 0; q < 3; q++) sheet[o + q] = v3[q]
      }
    }
    return { cx, cy, half, k }
  }
  const camSee = (p: Vec3): Vec3 => { const q = rotate(back, sub(p, camera.position)); return [camera.cx + (camera.focal * q[0]) / -q[2], camera.cy - (camera.focal * q[1]) / -q[2], -q[2]] }
  const lamp = rotate(camera.rotation, [-0.4, 0.5, 0.77])
  const { cx, cy, half, k } = draw(1, posed, camSee, inLight); draw(2, posed, camSee, (o, n) => even(o, n, lamp))
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const u = Math.floor(((x + 0.5) / k + cx - half) * scale), v = Math.floor(((y + 0.5) / k + cy - half) * scale); if (u < 0 || v < 0 || u >= photo.width || v >= photo.height) continue; const a = (v * photo.width + u) * 4, o = ((row * W + y) * W * COLS + x) * 3; for (let c = 0; c < 3; c++) sheet[o + c] = photo.data[a + c] }
  if (part === 'head' || part === 'eyes') [0, 0.9, -0.9].forEach((turn, i) => { const [s, c] = [Math.sin(turn), Math.cos(turn)]; draw(3 + i, rest, ([x, y, z]) => [(x * c - z * s) * 1000, -y * 1000, -(x * s + z * c)], (o, n) => even(o, n, [-0.4 * c + 0.77 * s, 0.5, 0.4 * s + 0.77 * c])) })
})
png(`${S}/lab/${out}.png`, W * COLS, W * jobs.length, sheet)
console.log('drawn', out)
