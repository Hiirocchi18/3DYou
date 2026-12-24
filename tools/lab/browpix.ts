/** browpix.ts out.png keys... : both brows of each photo, and the same with what counts as brow in green */
import { browsOf } from '@/bake/brows'
import { loadReading, png } from './lib'
import { raw } from './stage'
const [out, ...keys] = process.argv.slice(2), W = 420, H = 150, pix = new Uint8ClampedArray(W * 2 * H * keys.length * 3)
for (const [row, key] of keys.entries()) {
  const r = (await loadReading(key)) as any, image = raw(key), f = r.face.points, at = (id: number) => [f[id * 3], f[id * 3 + 1]]
  // eyes are 63 mm apart, so that is the scale
  const [a, b] = [at(468), at(473)], unit = Math.hypot(a[0] - b[0], a[1] - b[1], (f[468 * 3 + 2] - f[473 * 3 + 2]) || 0) / 63, brows = browsOf(r.face, { x: 0, y: 0, scale: 1, image }, unit)
  const [cx, cy] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 10 * unit], k = (unit * 125) / W
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const px = cx + (x + 0.5 - W / 2) * k, py = cy + (y + 0.5 - H / 2) * k, X = Math.max(0, Math.min(image.width - 1, Math.floor(px))), Y = Math.max(0, Math.min(image.height - 1, Math.floor(py))), o = (Y * image.width + X) * 4, m = brows(px, py)
    for (let c = 0; c < 3; c++) { const v = image.data[o + c], at = ((row * H + y) * W * 2 + x) * 3 + c; pix[at] = v; pix[at + W * 3] = c === 1 ? v + (255 - v) * m * 0.7 : v * (1 - m * 0.5) } }
  console.log(key, 'unit', unit.toFixed(2))
}
png(out, W * 2, H * keys.length, pix)
