import { pixelsPerMetre } from '@/photo/scale'
import { readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { BodyModel, averageShape } from '@/body/BodyModel'
import { readPack } from '@/core/pack'
import { renderDepth, projectPoints } from '@/core/raster'
import type { Reading, View } from '@/photo/types'
export const S = '/tmp/claude-0/s/339152170138/scratchpad'
export const loadBody = async () => new BodyModel(await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/body.pack')) as any))
export async function loadReading(key: string): Promise<Reading> {
  const r = await storedReading(key)
  // readings that were stored before the app mended cut-outs
  const mended = process.env.NOMEND ? null : await import('@/photo/mend').then(({ mendCutout }) => mendCutout(r.body, r.head, r.pose, r, pixelsPerMetre(r.pose)), () => null)
  const whole = mended ? { ...r, body: { ...r.body, ...mended.body }, head: { ...r.head, ...mended.head } } : r
  // tan leather that the network took for skin, where the code knows it already
  const classes = process.env.NOMEND ? null : await import('@/photo/leather').then(({ leatherIn }) => leatherIn(whole.body, whole.pose, pixelsPerMetre(whole.pose)), () => null)
  return classes ? { ...whole, body: { ...whole.body, classes } } : whole
}
export async function storedReading(key: string): Promise<Reading> {
  const { data, arrays } = await readPack<any>(new Uint8Array(readFileSync(`${S}/readings/${key}.pack`)) as any)
  const plane = (n: string, size: number) => ({ width: size, height: size, data: Float32Array.from(arrays[n] as any, (v: number) => v / 255) })
  const view = (n: string): View => {
    const { crop, size } = data[n]
    return { crop, size, image: { width: size, height: size, data: new Uint8ClampedArray(arrays[`${n}.image`] as any) }, matte: plane(`${n}.matte`, size),
      classes: Object.fromEntries(['background', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'other'].map((c) => [c, plane(`${n}.${c}`, size)])) as any,
      normals: { width: size, height: size, data: Float32Array.from(arrays[`${n}.normals`] as any, (v: number) => v / 32767) } }
  }
  return { ...data, body: view('body'), head: view('head'), face: arrays.face ? { points: arrays.face as Float32Array, expression: data.expression } : null, hands: { l: (arrays.handL as any) ?? null, r: (arrays.handR as any) ?? null } }
}
export function png(path: string, w: number, h: number, rgb: ArrayLike<number>, ch = 3) {
  const raw = Buffer.alloc(h * (w * 3 + 1))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) raw[y * (w * 3 + 1) + 1 + x * 3 + c] = rgb[(y * w + x) * ch + c]
  const T = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c })
  const crc = (b: Buffer) => { let c = -1; for (const v of b) c = T[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0 }
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o }
  const hd = Buffer.alloc(13); hd.writeUInt32BE(w, 0); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = 2
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0))]))
}
export const START: Record<string, number> = { '017': 0.9, '058': 0.1, '161': 0.9, '174': 0.1, '145': 0.9, '066': 0.1, '207': 0.1, '000': 0.1, '125': 0.1, '141': 0.9, '183': 0.1, '014': 0.9 }
export const startShape = (key: string) => { const s = averageShape(); s.macros.frame = START[key] ?? 0.5; s.macros.age = 0.55; return s }
/** Shaded picture of camera-space triangles, optionally over an image. */
export function shade(points: Float32Array, tris: ArrayLike<number>, cam: any, size: number, under?: { data: ArrayLike<number> }, alpha = 1, color = [205, 205, 210]) {
  const out = new Uint8ClampedArray(size * size * 3)
  if (under) for (let i = 0; i < size * size; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = under.data[i * 4 + c]; else out.fill(40)
  const { triangle } = renderDepth(projectPoints(cam, points), tris, size, size)
  for (let i = 0; i < size * size; i++) { const t = triangle[i]; if (t < 0) continue
    const [a, b, c] = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]]; const u = [0, 1, 2].map((k) => points[b * 3 + k] - points[a * 3 + k]), v = [0, 1, 2].map((k) => points[c * 3 + k] - points[a * 3 + k])
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n) || 1
    const s = 0.25 + 0.75 * Math.max(0, (n[0] * 0.35 + n[1] * 0.5 + n[2] * 0.8) / l); for (let k = 0; k < 3; k++) out[i * 3 + k] = out[i * 3 + k] * (1 - alpha) + color[k] * s * alpha }
  return out
}
export const viewCamera = (camera: any, crop: any, size: number) => ({ width: size, height: size, focal: (camera.focal * size) / (2 * crop.half), cx: ((camera.cx - crop.cx) / crop.half + 1) * 0.5 * size, cy: ((camera.cy - crop.cy) / crop.half + 1) * 0.5 * size })
export function hstack(parts: Uint8ClampedArray[], size: number) { const w = size * parts.length, out = new Uint8ClampedArray(w * size * 3); parts.forEach((p, k) => { for (let y = 0; y < size; y++) out.set(p.subarray(y * size * 3, (y + 1) * size * 3), (y * w + k * size) * 3) }); return { data: out, w, h: size } }
/** Turned copy of camera-space points about the vertical axis through their middle. */
export function turned(points: Float32Array, angle: number) { const out = points.slice(); let cx = 0, cz = 0; const n = points.length / 3; for (let i = 0; i < n; i++) { cx += points[i * 3] / n; cz += points[i * 3 + 2] / n } const s = Math.sin(angle), c = Math.cos(angle); for (let i = 0; i < n; i++) { const x = points[i * 3] - cx, z = points[i * 3 + 2] - cz; out[i * 3] = cx + c * x + s * z; out[i * 3 + 2] = cz - s * x + c * z } return out }
