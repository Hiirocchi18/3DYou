/** mattedark.ts key x0 y0 x1 y1 (shares of the view): the view in log brightness | matte | clothes class | other+skin class, enlarged */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { png, S } from './lib'
const [key, ...box] = process.argv.slice(2), r = deserialize(readFileSync(`${S}/lab/arms/${key}.bin`)) as any, { size, image, matte, classes } = r.body
const [x0, y0, x1, y1] = (box.length ? box.map(Number) : [0, 0, 1, 1]).map((v) => Math.round(v * size)), w = x1 - x0, h = y1 - y0, k = Math.max(1, Math.floor(620 / Math.max(w, h))), W = w * k * 4, H = h * k, img = new Uint8Array(W * H * 3)
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const n = Math.floor(x / (w * k)), i = (y0 + Math.floor(y / k)) * size + x0 + Math.floor((x % (w * k)) / k), o = (y * W + x) * 3
  if (n === 0) for (let c = 0; c < 3; c++) img[o + c] = 255 * Math.pow(image.data[i * 4 + c] / 255, 0.45)
  else { const v = n === 1 ? matte.data[i] : n === 2 ? classes.clothes.data[i] : classes.other.data[i] + classes.bodySkin.data[i] + classes.faceSkin.data[i]; img[o] = img[o + 1] = img[o + 2] = 255 * Math.max(0, Math.min(1, v)) }
}
png(`${S}/lab/md.png`, W, H, img, 3); console.log(size, w, h, k)
