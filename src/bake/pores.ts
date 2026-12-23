/** Skin finer than the pixels of a photo, taken from a CC0 skin: pores and tiny spots, but no wrinkles. */
import { gaussianBlur, luminance, plane, type Rgba } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { EPS, linear, lookup } from './texels'

/** What the CC0 skin shows in detail, as the log of its brightness against its surroundings of three sizes. */
const SIZES = [1.2, 2.6, 5.6]
export function pores(base: Rgba, size: number): (pixel: number, texels: number) => number {
  const from = lookup(base, size)
  const tone = plane(size, size)
  for (let i = 0; i < size * size; i++) {
    const q = from(i)
    tone.data[i] = Math.log(luminance(linear[base.data[q]], linear[base.data[q + 1]], linear[base.data[q + 2]]) + EPS)
  }
  const around = SIZES.map((s) => gaussianBlur(tone, (s * size) / 2048).data)
  return (pixel, texels) => {
    // half a pixel of the photo, and a little for its lens
    const sigma = (texels * 0.7 * 2048) / size
    if (sigma < SIZES[0] / 2) return 0
    const at = Math.min(SIZES.length - 1, Math.max(0, Math.log2(sigma / SIZES[0]) / Math.log2(SIZES[1] / SIZES[0])))
    const k = Math.min(SIZES.length - 2, at | 0)
    const usual = around[k][pixel] + (around[k + 1][pixel] - around[k][pixel]) * (at - k)
    // wrinkles are personal, so only what is faint enough to be pores gets through
    return 0.12 * Math.tanh((tone.data[pixel] - usual) / 0.12) * smoothstep(SIZES[0] / 2, SIZES[0], sigma)
  }
}
