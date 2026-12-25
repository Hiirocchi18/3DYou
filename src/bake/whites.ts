/** Brings clothes into the light that was found on the skin. */
import type { ScanGarment } from '@/avatar/types'
import { linearToLab, luminance } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Look } from './look'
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

/** What the photo has to show to call a cloth white: the weakest channel, blue against red, and the most tint (Lab) that the light may have left on it. */
const CLEAR = 0.6
const COLD = 0.93
const TINT = 14
/** Share of that tint that stays. */
const LEFT = 0.2

/** Cloth that the photo itself shows as white is white, also where the light measured on the skin says cream. Changes `own`, `lit` and `lab`. */
export function plainWhite(looks: Pick<Look, 'known' | 'label' | 'own' | 'lit' | 'lab'>[], garment: number): void {
  const [own, photo] = [[[], [], []], [[], [], []]] as number[][][]
  for (const look of looks)
    for (let i = 0; i < look.known.length; i += 3) {
      if (!look.known[i] || look.label[i] !== garment) continue
      for (let k = 0; k < 3; k++) {
        own[k].push(look.own[i * 3 + k])
        photo[k].push(look.own[i * 3 + k] * look.lit[i * 3 + k])
      }
    }
  if (own[0].length < 200) return
  const [cloth, seen] = [own, photo].map((list) => list.map((values) => values.sort((a, b) => a - b)[values.length >> 1]))
  const [l, a, b] = linearToLab(cloth[0], cloth[1], cloth[2])
  if (Math.min(...seen) < CLEAR || seen[2] < COLD * seen[0] || l < 80 || Math.hypot(a, b) > TINT) return
  const grey = luminance(cloth[0], cloth[1], cloth[2])
  const gain = cloth.map((v) => (grey / v) ** (1 - LEFT))
  for (const look of looks)
    for (let i = 0; i < look.known.length; i++) {
      if (look.label[i] !== garment || !look.own[i * 3 + 1]) continue
      for (let k = 0; k < 3; k++) {
        const o = i * 3 + k
        const before = look.own[o]
        look.own[o] = Math.min(1, before * gain[k])
        look.lit[o] *= before / look.own[o]
      }
      look.lab.set(linearToLab(look.own[i * 3], look.own[i * 3 + 1], look.own[i * 3 + 2]), i * 3)
    }
}
