/** Small things that everything working on texels shares. */
import { linearToSrgb, type Rgba } from '@/core/image'

/** Keeps logs and quotients of dark colours in bounds. */
export const EPS = 0.004

/** Linear light of a byte. */
export const linear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})
export const toByte = (v: number) => Math.round(255 * linearToSrgb(Math.min(1, Math.max(0, v))))

/** Colour of a texture at texel coordinates of another size, nearest pixel, as an offset into its data. */
export const lookup = (image: Rgba, size: number) => {
  const k = image.width / size
  return (pixel: number) => (Math.min(image.height - 1, ((pixel / size) | 0) * k) | 0) * image.width * 4 + (Math.min(image.width - 1, (pixel % size) * k) | 0) * 4
}

/** Mean colour of the pixels within a cell, linear. */
export function average({ width, height, data }: Rgba, x: number, y: number, step: number, out: Float32Array): void {
  const r = (step - 1) / 2
  const [x0, x1] = [Math.max(0, Math.floor(x - r)), Math.min(width - 1, Math.floor(x + r))]
  const [y0, y1] = [Math.max(0, Math.floor(y - r)), Math.min(height - 1, Math.floor(y + r))]
  out.fill(0)
  for (let j = y0; j <= y1; j++)
    for (let i = x0; i <= x1; i++) {
      const o = (j * width + i) * 4
      for (let c = 0; c < 3; c++) out[c] += linear[data[o + c]]
    }
  const count = Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1))
  for (let c = 0; c < 3; c++) out[c] /= count
}
