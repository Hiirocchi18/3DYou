/** Brings clothes into the light that was found on the skin. */
import type { ScanGarment } from '@/avatar/types'
import { luminance } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { linear, toByte } from './texels'

/** Hardly any cloth is lighter than this. */
const WHITE = 0.85

/**
 * The textures of clothes are made as if the photo were exposed for the person. Where the light is `exposure` times as
 * strong, all of them are darker by as much, with one exception: a photo cannot show anything brighter than white, so
 * white cloth in the sun looks just as white, and must not turn grey. In the light of the photo it is drawn with the
 * share `exposed` of that light instead.
 */
export function underLight(garment: ScanGarment, exposure: number): ScanGarment {
  const { color } = garment.maps
  const levels: number[] = []
  for (let i = 0; i < color.data.length; i += 4 * 13) if (color.data[i + 3] >= 128) levels.push(luminance(linear[color.data[i]], linear[color.data[i + 1]], linear[color.data[i + 2]]))
  if (levels.length < 50 || Math.abs(exposure - 1) < 0.02) return garment
  levels.sort((a, b) => a - b)
  const bright = Math.max(0.01, levels[Math.floor(levels.length * 0.85)])
  const own = 1 / exposure
  const wanted = exposure > 1 ? lerp(own, 1, smoothstep(0.5, 0.8, bright)) : own
  const gain = Math.min(wanted, clamp(WHITE / bright, Math.min(1, own), Math.max(1, own)))
  const table = Uint8ClampedArray.from(linear, (v) => toByte(v * gain))
  const data = color.data.map((v, i) => (i % 4 === 3 ? v : table[v]))
  return { ...garment, maps: { ...garment.maps, color: { ...color, data } }, exposed: own / gain }
}
