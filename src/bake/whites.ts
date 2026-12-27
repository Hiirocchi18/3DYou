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
  // white leather is no brighter than its laces allow (`shoeLight.ts`)
  const [from, to] = garment.slot === 'shoes' ? [0.45, 0.6] : [0.5, 0.8]
  const wanted = exposure > 1 ? lerp(own, 1, smoothstep(from, to, bright)) : own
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
export function plainWhite(looks: Part[], garment: number): void {
  const [cloth, seen] = usualOf(looks, garment) ?? []
  if (!cloth || !seen) return
  const [l, a, b] = linearToLab(cloth[0], cloth[1], cloth[2])
  if (Math.min(...seen) < CLEAR || seen[2] < COLD * seen[0] || l < 80 || Math.hypot(a, b) > TINT) return
  const grey = luminance(cloth[0], cloth[1], cloth[2])
  dyeBy(looks, garment, cloth.map((v) => (grey / v) ** (1 - LEFT)))
}

/** Lightness (Lab) from which on cloth counts as light, and the least strength of colour in the photo that is a dye. */
const LIGHT = [58, 70]
const DYED = 7
/** Strength of colour that light cloth may have when it is another one than in the photo, and the share of the photo's colour it gets instead. */
const TURNED = 5
const KEPT = 0.6
/** Two colours are different ones below the first, and shades of one above the second (cosine between them in a and b of Lab): cream and mint, cream and butter. */
const SHADE = [0.4, 0.75]
/** How much more colourful than in the photo cloth of middle lightness may be, and where that begins (Lab): washed jeans are no ink. */
const RICHER = 0.7
const DARK = 22

/**
 * Light cloth shows its dye in the photo, so without the light it cannot be more colourful than there: a pale blue shirt
 * would turn mint green. And what is rose or cream in the photo is not icy blue or mint: the light on the skin is warmer than that on
 * the cloth when the sun is low. Darker cloth may gain some colour. Changes `own`, `lit` and `lab`.
 */
export function paleDye(looks: Part[], garment: number): void {
  const [cloth, seen] = usualOf(looks, garment) ?? []
  if (!cloth || !seen) return
  const level = luminance(cloth[0], cloth[1], cloth[2]) / Math.max(1e-4, luminance(seen[0], seen[1], seen[2]))
  const shown = seen.map((v) => Math.max(1e-4, v * level))
  const [[l, a, b], [, c, d]] = [linearToLab(cloth[0], cloth[1], cloth[2]), linearToLab(shown[0], shown[1], shown[2])]
  const [much, least] = [Math.hypot(a, b), Math.hypot(c, d)]
  const share = smoothstep(LIGHT[0], LIGHT[1], l)
  const alike = (a * c + b * d) / Math.max(1e-6, much * least)
  const turned = share * (1 - smoothstep(SHADE[0], SHADE[1], alike)) * smoothstep(DYED - 1, DYED + 1, least) * smoothstep(TURNED - 1, TURNED + 1, much)
  if (turned > 0.02) {
    const grey = luminance(cloth[0], cloth[1], cloth[2])
    return dyeBy(looks, garment, cloth.map((v, k) => ((grey * (shown[k] / grey) ** KEPT) / Math.max(1e-4, v)) ** turned))
  }
  // where the two are no shades of the same colour, the light was strong and the photo does not tell
  if (least < DYED || a * c + b * d < 0.6 * much * least || l < DARK) return
  const most = least * (1 + RICHER * (1 - share))
  if (much > most) dyeBy(looks, garment, cloth.map((v, k) => (shown[k] / Math.max(1e-4, v)) ** ((much - most) / (much - least))))
}

type Part = Pick<Look, 'known' | 'label' | 'own' | 'lit' | 'lab'>

/** Usual own colour of a garment and its usual colour in the photo (linear), or null where little of it is seen. */
function usualOf(looks: Part[], garment: number): number[][] | null {
  const [own, photo] = [[[], [], []], [[], [], []]] as number[][][]
  for (const look of looks)
    for (let i = 0; i < look.known.length; i += 3) {
      if (!look.known[i] || look.label[i] !== garment) continue
      for (let k = 0; k < 3; k++) {
        own[k].push(look.own[i * 3 + k])
        photo[k].push(look.own[i * 3 + k] * look.lit[i * 3 + k])
      }
    }
  return own[0].length < 200 ? null : [own, photo].map((list) => list.map((values) => values.sort((a, b) => a - b)[values.length >> 1]))
}

/** Changes the own colour of a garment by a factor per channel and gives the rest to the light. */
function dyeBy(looks: Part[], garment: number, gain: number[]): void {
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
