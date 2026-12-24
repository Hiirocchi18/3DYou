/** headclass.ts keys...: the head view of a reading | the class of each pixel | how much "other thing", with the face landmarks: <key>.headclass.png */
import { loadReading, png, S } from './lib'
for (const key of process.argv.slice(2)) {
  const r: any = await loadReading(key), v = r.head, n = v.size, c = v.classes, w = n * 3, out = new Uint8Array(w * n * 3)
  const tint: Record<string, number[]> = { background: [40, 60, 160], hair: [150, 90, 30], bodySkin: [240, 180, 150], faceSkin: [255, 210, 180], clothes: [40, 160, 80], other: [240, 40, 200] }, names = Object.keys(tint)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x; for (let k = 0; k < 3; k++) { out[(y * w + x) * 3 + k] = v.image.data[i * 4 + k]; out[(y * w + n + x) * 3 + k] = names.reduce((s, m) => s + tint[m][k] * c[m].data[i], 0); out[(y * w + 2 * n + x) * 3 + k] = Math.min(255, c.other.data[i] * 255 * 0.7 + v.image.data[i * 4 + k] * 0.3) } }
  const p = r.face?.points; if (p) for (let id = 0; id < p.length / 3; id++) { const x = Math.round(((p[id * 3] - v.crop.cx) / v.crop.half / 2 + 0.5) * n), y = Math.round(((p[id * 3 + 1] - v.crop.cy) / v.crop.half / 2 + 0.5) * n); if (x > 0 && y > 0 && x < n && y < n) { out[(y * w + 2 * n + x) * 3] = 255; out[(y * w + 2 * n + x) * 3 + 1] = 255 } }
  png(`${S}/lab/${key}.headclass.png`, w, n, out, 3); console.log(key, n, 'crop', v.crop, 'face', !!p, 'notes', r.expression ? Object.entries(r.expression).filter(([, x]: any) => x > 0.2).map(([a, b]: any) => a + ':' + b.toFixed(2)).join(' ') : '')
}
