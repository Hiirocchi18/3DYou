/**
 * What kind of hair the photo shows. Lines of straight hair follow the way the whole hair runs; the more it curls, the more
 * they turn away from it. Braids do that as well, but their pattern is fine and hangs far down.
 */
import { gaussianBlur, plane, type Plane } from '@/core/image'
import { clamp } from '@/core/linalg'
import type { PhotoHair } from './photoView'

export const HAIR_KINDS = ['straight', 'wavy', 'curly', 'coily', 'braids', 'locs'] as const
export type HairKind = (typeof HAIR_KINDS)[number]

export interface Texture {
  kind: HairKind
  /** Width of a curl or a plait in metres. */
  size: number
  /** Mean angle between the lines and the way of the whole hair, in degrees. */
  turn: number
  /** Contrast of the pattern from fine to coarse, see SCALES. */
  contrast: number[]
}

/** Blur of the four bands in metres. */
const SCALES = [0.001, 0.002, 0.004, 0.008]

/** What the kinds look like when nothing has been measured. */
export const usualTexture = (kind: HairKind): Texture => ({ kind, size: { straight: 0, wavy: 0.05, curly: 0.014, coily: 0.0035, braids: 0.011, locs: 0.0105 }[kind], turn: 0, contrast: [0, 0, 0, 0] })

/** `view` has to be as fine as the picture itself, `grain` is the size of its pixels at the head in metres. */
export function readTexture(view: PhotoHair, grain: number, long: boolean, height: number): Texture {
  const { size, color, mask, lines, edge } = view
  const n = size * size
  const light = plane(size, size)
  for (let i = 0; i < n; i++) light.data[i] = Math.log(0.02 + 0.3 * color.data[i * 3] + 0.6 * color.data[i * 3 + 1] + 0.1 * color.data[i * 3 + 2])
  const wide = 0.009 / grain
  const [mainC, mainS] = [0, 1].map((c) => gaussianBlur({ width: size, height: size, data: Float32Array.from({ length: n }, (_, i) => lines.data[i * 2 + c] * mask.data[i]) }, wide))
  let turn = 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    if (edge.data[i] < 3) continue
    const [a, b, c, d] = [lines.data[i * 2], lines.data[i * 2 + 1], mainC.data[i], mainS.data[i]]
    const [l, m] = [Math.hypot(a, b), Math.hypot(c, d)]
    if (l < 0.2 || m < 0.02) continue
    // angles are doubled, because a line has no direction
    turn += (l * Math.acos(clamp((a * c + b * d) / (l * m), -1, 1)) * 90) / Math.PI
    sum += l
  }
  turn = sum ? turn / sum : 0
  const blurred = (metres: number): Plane => gaussianBlur(light, metres / grain)
  const contrast = SCALES.map((s) => {
    const [fine, broad] = [blurred(s), blurred(s * 1.6)]
    let energy = 0
    let area = 0
    for (let i = 0; i < n; i++) {
      if (edge.data[i] < 2 + (s * 1.5) / grain) continue
      energy += (fine.data[i] - broad.data[i]) ** 2
      area++
    }
    return area ? Math.sqrt(energy / area) : 0
  })
  return { ...judge(turn, contrast, long, height), turn, contrast }
}

/** Fine pattern against coarse one: braids and coils are fine, curls are coarse. */
function judge(turn: number, contrast: number[], long: boolean, height: number): Pick<Texture, 'kind' | 'size'> {
  const [, fine, , coarse] = contrast
  if (turn < 8.5) return { kind: 'straight', size: 0 }
  if (turn < 17.5) return { kind: 'wavy', size: 0.05 }
  if (long) return fine > coarse * 1.5 ? usualTexture('braids') : { kind: 'curly', size: 0.016 }
  if (fine > coarse && height < 0.04) return usualTexture('coily')
  // the band with the most contrast is about half as wide as a curl
  return { kind: 'curly', size: clamp(0.006 + 0.007 * (coarse / Math.max(0.01, fine)), 0.01, 0.018) }
}
