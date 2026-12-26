/** classes.ts keys…: the body view with its classes: clothes red, other green, skin blue, hair yellow, background dark (classes_<key>.png) */
import { loadReading, png, S } from './lib'
for (const key of process.argv.slice(2)) {
  const { body } = await loadReading(key) as any, n = body.size, out = new Uint8Array(n * n * 3 * 2)
  const { clothes, other, bodySkin, faceSkin, hair } = body.classes
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, o = (y * n * 2 + x) * 3, q = (y * n * 2 + n + x) * 3
    for (let k = 0; k < 3; k++) out[o + k] = body.image.data[i * 4 + k]
    const m = 0.25 + 0.75 * body.matte.data[i]
    out[q] = 255 * m * Math.min(1, clothes.data[i] + hair.data[i]); out[q + 1] = 255 * m * Math.min(1, other.data[i] + hair.data[i]); out[q + 2] = 255 * m * Math.min(1, bodySkin.data[i] + faceSkin.data[i])
  }
  png(`${S}/lab/classes_${key}.png`, n * 2, n, out); console.log(key, n)
}
