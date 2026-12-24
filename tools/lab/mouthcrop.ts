/** mouthcrop.ts out.png keys... : the mouths of the photos, with the edges that readMouth found as ticks at the sides */
import { settleLips } from '@/fit/lips'
import { readMouth } from '@/photo/teeth'
import { loadReading, png } from './lib'
import { raw } from './stage'
const [out, ...keys] = process.argv.slice(2), W = 420, H = 262, cols = 4, rows = Math.ceil(keys.length / cols), pix = new Uint8ClampedArray(W * cols * H * rows * 3)
for (const [n, key] of keys.entries()) {
  const r = (await loadReading(key)) as any, image = raw(key), detail = { x: 0, y: 0, scale: 1, image } as any, face = settleLips(r.face, detail), f = face.points, m = readMouth(face, detail), at = (id: number) => [f[id * 3], f[id * 3 + 1]]
  const [a, b, u, l] = [at(61), at(291), at(13), at(14)], cx = (a[0] + b[0]) / 2, cy = (u[1] + l[1]) / 2, k = (Math.hypot(a[0] - b[0], a[1] - b[1]) * 1.35) / W
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const px = cx + (x - W / 2) * k, py = cy + (y - H / 2) * k, o = (Math.max(0, Math.min(image.height - 1, Math.floor(py))) * image.width + Math.max(0, Math.min(image.width - 1, Math.floor(px)))) * 4, at_ = ((Math.floor(n / cols) * H + y) * W * cols + (n % cols) * W + x) * 3; for (let c = 0; c < 3; c++) pix[at_ + c] = image.data[o + c] }
  const mark = (py: number, rgb: number[]) => { const y = Math.round((py - cy) / k + H / 2); if (y < 0 || y >= H) return; for (let x = 0; x < W; x++) if (x < 40 || x > W - 40) for (let c = 0; c < 3; c++) pix[((Math.floor(n / cols) * H + y) * W * cols + (n % cols) * W + x) * 3 + c] = rgb[c] }
  mark(u[1], [255, 255, 255]); mark(l[1], [255, 255, 255])
  if (m) { mark(u[1] + (l[1] - u[1]) * m.upper, [0, 255, 0]); mark(l[1] - (l[1] - u[1]) * m.lower, [255, 255, 0]); console.log(key, m.upper.toFixed(2), m.lower.toFixed(2)) } else console.log(key, 'closed')
}
png(out, W * cols, H * rows, pix)
