/**
 * In the light of the photo the avatar has to look like the photo. The own colours of the skin are only what this skin can
 * plausibly be, and below highlights and beside strands they are filled in. Whatever is missing then to the colour
 * in the photo belongs to the light at that place.
 */
import { luminance, type Rgba } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import { channelsOf, FAINT, hueByte, hueOf, ofBytes, shareByte } from './shadows'
import { linear } from './texels'

/** What the photo shows on the texels of the skin map. */
export interface Shown {
  /** Its colour, three bytes per texel. */
  color: Uint8Array
  /** Its smooth light there. */
  lit: Float32Array
  /** How certain it is that this is skin, whatever shines on it. */
  trust: Uint8Array
}

/** Differences in the log of the light that nobody sees: the maps stay as they are. */
const SAME = 0.025
/** From this brightness on, a channel is burnt out and can be anything above. */
const FULL = 0.985
/** Share of the light that a highlight has at most. */
const SHINE = 0.94
const WEIGHTS: Vec3 = [0.2126, 0.7152, 0.0722]

/**
 * Describes the light on the skin against the light that the avatar stands in, `to`, instead of the one by which its own
 * colours were measured, `from`. The two differ in tint and strength alone. `shadow` holds three bytes per texel, see shadows.ts.
 */
export function against(shadow: Uint8Array, lit: Float32Array, from: ArrayLike<number>, to: ArrayLike<number>): void {
  const ratio = [0, 1, 2].map((k) => from[k] / to[k]) as Vec3
  if (ratio.every((v) => Math.abs(Math.log(v)) < SAME / 5)) return
  const [warm, rosy] = hueOf(ratio)
  const level = (ratio[0] * ratio[1] ** 2 * ratio[2]) ** 0.25
  for (let i = 0; i < shadow.length; i += 3) {
    const old = ofBytes(shadow[i], shadow[i + 1], shadow[i + 2])
    shadow[i] = shareByte(old.share * level)
    shadow[i + 1] = hueByte(old.warm + warm)
    shadow[i + 2] = hueByte(old.rosy + rosy)
    for (let k = 0; k < 3; k++) lit[i + k] /= ratio[k]
  }
}

/** Changes the light in `extra` and in the alpha of `relief`, see the skin material for what they hold. `light` are the harmonics. */
export function settleLight(color: Rgba, extra: Rgba, relief: Rgba, { color: shown, lit, trust }: Shown, light: ArrayLike<number>): void {
  const level = Math.max(1e-3, luminance(light[0], light[1], light[2]))
  const glint: Vec3 = [light[0] / level, light[1] / level, light[2] / level]
  const wanted: Vec3 = [0, 0, 0]
  const own: Vec3 = [0, 0, 0]
  const now: Vec3 = [0, 0, 0]
  for (let i = 0; i < trust.length; i++) {
    const sure = trust[i] / 255
    if (sure < 0.02) continue
    const [o, q] = [i * 4, i * 3]
    const old = ofBytes(extra.data[o + 2], extra.data[o + 3], relief.data[o + 3])
    const before = channelsOf(old)
    let shine = (extra.data[o] / 255) ** 2
    const sum = Math.max(1e-4, luminance(...before))
    let most = 0
    for (let k = 0; k < 3; k++) {
      wanted[k] = linear[shown[q + k]] + FAINT
      own[k] = linear[color.data[o + k]] * lit[q + k] + FAINT
      const drawn = before[k] * (own[k] + (shine * glint[k]) / sum)
      if (wanted[k] > FULL) wanted[k] = Math.max(wanted[k], drawn)
      most += (WEIGHTS[k] * wanted[k]) / glint[k]
    }
    if (shine > SHINE * most) {
      shine = SHINE * most
      extra.data[o] = Math.floor(255 * Math.sqrt(shine))
    }
    // wanted = hue x (strength x own + shine x glint), and the brightness of the hue is 1: that leaves the strength,
    // for which there is one solution. The search starts below it and gets there without ever passing it.
    let strength = 0
    let widest = 0
    for (let k = 0; k < 3; k++) {
      strength += (WEIGHTS[k] * wanted[k]) / own[k]
      widest = Math.max(widest, glint[k] / own[k])
    }
    strength = Math.max(0, strength - shine * widest)
    for (let round = 0; round < (shine ? 6 : 0); round++) {
      let [off, slope] = [-1, 0]
      for (let k = 0; k < 3; k++) {
        const all = strength * own[k] + shine * glint[k]
        off += (WEIGHTS[k] * wanted[k]) / all
        slope += (WEIGHTS[k] * wanted[k] * own[k]) / (all * all)
      }
      strength += off / slope
    }
    most = 0
    for (let k = 0; k < 3; k++) {
      now[k] = (strength * wanted[k]) / (strength * own[k] + shine * glint[k])
      most = Math.max(most, Math.abs(Math.log(now[k] / before[k])))
    }
    if (most < SAME) continue
    const [warm, rosy] = hueOf(now)
    const share = Math.log((now[0] * now[1] ** 2 * now[2]) ** 0.25)
    const mix = (a: number, b: number) => a + (b - a) * sure
    extra.data[o + 2] = shareByte(Math.exp(mix(Math.log(Math.max(1e-3, old.share)), share)))
    extra.data[o + 3] = hueByte(mix(old.warm, warm))
    relief.data[o + 3] = hueByte(mix(old.rosy, rosy))
  }
}
