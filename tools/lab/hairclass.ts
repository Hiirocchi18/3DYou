/** hairclass.ts out.png keys... : eyes and brows of each photo, and what the segmentation calls hair there (white) */
import { loadReading, png } from './lib'
import { raw } from './stage'
const [out, ...keys] = process.argv.slice(2), W = 420, H = 150, pix = new Uint8ClampedArray(W * 2 * H * keys.length * 3)
for (const [row, key] of keys.entries()) {
  const r = (await loadReading(key)) as any, image = raw(key), f = r.face.points, at = (id: number) => [f[id * 3], f[id * 3 + 1]], { crop, size, classes } = r.head
  const [a, b] = [at(468), at(473)], unit = Math.hypot(a[0] - b[0], a[1] - b[1]) / 63, [cx, cy] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 10 * unit], k = (unit * 125) / W
  if (!row) console.log(JSON.stringify(crop), size)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const px = cx + (x + 0.5 - W / 2) * k, py = cy + (y + 0.5 - H / 2) * k, X = Math.max(0, Math.min(image.width - 1, Math.floor(px))), Y = Math.max(0, Math.min(image.height - 1, Math.floor(py))), o = (Y * image.width + X) * 4
    const [hx, hy] = [Math.floor(((px - crop.cx) / crop.half + 1) * size / 2), Math.floor(((py - crop.cy) / crop.half + 1) * size / 2)], v = classes.hair.data[Math.max(0, Math.min(size - 1, hy)) * size + Math.max(0, Math.min(size - 1, hx))] * 255
    for (let c = 0; c < 3; c++) { const at = ((row * H + y) * W * 2 + x) * 3 + c; pix[at] = image.data[o + c]; pix[at + W * 3] = v } }
}
png(out, W * 2, H * keys.length, pix)
