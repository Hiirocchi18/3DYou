/** armdraw.ts key: the photo's cut-out with the arms of the network (red) and after the rules (green) */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { png, S } from './lib'
import { elbowsOfHands, hangUnseen, withoutImagined } from '@/fit/start'
const key = process.argv[2], r = deserialize(readFileSync(`${S}/lab/arms/${key}.bin`)) as any, len = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const mid = (a: number, c: 'x' | 'y') => (r.pose[a][c] + r.pose[a + 1][c]) / 2, wm = (a: number) => [0, 1, 2].map((k) => (r.pose[a].world[k] + r.pose[a + 1].world[k]) / 2)
const ppm = Math.hypot(mid(11, 'x') - mid(23, 'x'), mid(11, 'y') - mid(23, 'y')) / Math.max(0.2, len(wm(11), wm(23)))
const pose = hangUnseen(withoutImagined(elbowsOfHands(r.pose, r.hands, r.body, ppm), r.hands, r.body, ppm), r.hands, r.body, { width: r.width, height: r.height }, ppm)
const { crop, size, image, matte, classes } = r.body, k = size / (2 * crop.half), rgb = new Uint8ClampedArray(size * size * 3)
for (let o = 0; o < size * size; o++) { const c = image ? [0, 1, 2].map((i) => image.data[o * 4 + i]) : [classes.bodySkin.data[o] * 255, classes.clothes.data[o] * 255, classes.other.data[o] * 255]; for (let i = 0; i < 3; i++) rgb[o * 3 + i] = c[i] * (0.35 + 0.65 * matte.data[o]) }
const line = (a: any, b: any, col: number[]) => { for (let t = 0; t <= 1; t += 0.001) { const u = (a.x + (b.x - a.x) * t - crop.cx + crop.half) * k, v = (a.y + (b.y - a.y) * t - crop.cy + crop.half) * k; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const x = Math.round(u + dx), y = Math.round(v + dy); if (x >= 0 && y >= 0 && x < size && y < size) for (let i = 0; i < 3; i++) rgb[(y * size + x) * 3 + i] = col[i] } } }
for (const [p, col] of [[r.pose, [255, 0, 0]], [pose, [0, 255, 0]]] as const) for (const a of [0, 1]) { line(p[11 + a], p[13 + a], col); line(p[13 + a], p[15 + a], col); line(p[11 + a], p[23 + a], col) }
png(`${S}/lab/ad_${key}`, size, size, rgb as any, 3); console.log(size, crop, 'image', !!image)
