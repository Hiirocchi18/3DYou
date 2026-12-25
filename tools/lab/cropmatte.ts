/** cropmatte.ts key cx cy half (photo pixels): the photo | brightened | matte | clothes+skin+other classes there, → cm.png */
import { loadReading, png, S } from './lib'
import { raw } from './stage'
const [key, ...n] = process.argv.slice(2), [cx, cy, half] = n.map(Number), r = await loadReading(key), v = r.body as any, img = raw(key) as any, N = 420, out = new Uint8Array(N * 4 * N * 3)
const at = (p: any, x: number, y: number) => { const s = v.size / (2 * v.crop.half), u = Math.round((x - v.crop.cx + v.crop.half) * s), w = Math.round((y - v.crop.cy + v.crop.half) * s); return u < 0 || w < 0 || u >= v.size || w >= v.size ? 0 : p.data[w * v.size + u] }
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const px = cx + ((x + 0.5) / N - 0.5) * 2 * half, py = cy + ((y + 0.5) / N - 0.5) * 2 * half, ix = Math.min(img.width - 1, Math.max(0, Math.floor(px))), iy = Math.min(img.height - 1, Math.max(0, Math.floor(py))), i = (iy * img.width + ix) * 4
  for (let c = 0; c < 3; c++) { out[(y * N * 4 + x) * 3 + c] = img.data[i + c]; out[(y * N * 4 + x + N) * 3 + c] = 255 * Math.pow(img.data[i + c] / 255, 0.45) }
  const m = at(v.matte, px, py), k = at(v.classes.clothes, px, py), s = at(v.classes.bodySkin, px, py) + at(v.classes.faceSkin, px, py) + at(v.classes.other, px, py) + at(v.classes.hair, px, py)
  for (let c = 0; c < 3; c++) out[(y * N * 4 + x + 2 * N) * 3 + c] = 255 * Math.min(1, Math.max(0, m))
  out.set([255 * k, 255 * s, 0].map((q) => Math.min(255, Math.max(0, q))), (y * N * 4 + x + 3 * N) * 3)
}
png(`${S}/lab/cm.png`, N * 4, N, out, 3); console.log(img.width, img.height, v.size, v.crop)
