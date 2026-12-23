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
