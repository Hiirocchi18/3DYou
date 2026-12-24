/** planes.ts key fields... : draws the planes that castShadows worked with (HAIRS=1 skin.ts with my debug snapshot writes them), cut to the face */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { png, S } from './lib'
import { raw } from './stage'
// AT=x0,y0,x1,y1 in pixels of the photo cuts another part
const [key, ...names] = process.argv.slice(2), P = deserialize(readFileSync(`${S}/lab/planes_${key}.bin`)) as any, photo = raw(key), { w, h, step } = P
let [x0, y0, x1, y1] = [w, h, 0, 0]; if (process.env.AT) [x0, y0, x1, y1] = process.env.AT.split(',').map((v) => Math.round(+v / step)); else for (let i = 0; i < w * h; i++) if (P.drawn[i] > 0.3) { const x = i % w, y = (i / w) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
const m = process.env.AT ? 0 : Math.round((x1 - x0) * 0.35); x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m)
const Z = Math.max(1, Math.round(330 / (x1 - x0 + 1))), W = (x1 - x0 + 1) * Z, H = (y1 - y0 + 1) * Z, n = names.length + 1, out = new Uint8ClampedArray(W * n * H * 3)
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const cx = x0 + Math.floor(x / Z), cy = y0 + Math.floor(y / Z), i = cy * w + cx, X = Math.min(photo.width - 1, Math.floor((x0 + (x + 0.5) / Z) * step)), Y = Math.min(photo.height - 1, Math.floor((y0 + (y + 0.5) / Z) * step))
  for (let c = 0; c < 3; c++) out[(y * W * n + x) * 3 + c] = photo.data[(Y * photo.width + X) * 4 + c]
  names.forEach((name, k) => { const v = P[name][i], g = /drawn|skin|bare|shaded|gain|brow|lips/.test(name) ? v * 255 : 128 + (v * 127) / (/warm|tinted|rosy/.test(name) ? 0.6 : 2); for (let c = 0; c < 3; c++) out[(y * W * n + W * (k + 1) + x) * 3 + c] = /warm|tinted|rosy/.test(name) ? 128 + (g - 128) * [1, 0, -1][c] : g }) }
png(`${S}/lab/planes.png`, W * n, H, out)
console.log(W, H, 'step', step)
