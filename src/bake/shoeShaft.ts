/** What the clothes layer still has to add to a pair of shoes: the shaft of a tall boot, or the socks above low shoes. */
import type { ScanGarment } from '@/avatar/types'
import { isFoot, isLeg } from '@/fit/shell'
import { lerp, smoothstep } from '@/core/linalg'
import type { Cut } from './cuts'
import type { Look } from './look'
import { BOOT, SHAFT, type Collar } from './shoeCollar'

/** Distance of a shaft from the leg where it meets the boot, and the height over which it widens to what the photo shows. */
const CLOSE = 0.013
const WIDEN = 0.075
/** The boot goes on inside of the shaft up to its opening, and needs this much room there. */
const INSIDE = 0.0115
const LAP = 0.035

/** Height at rest where the shaft begins that lies over a boot with this opening. */
export const shaftFrom = ({ front }: Collar['opening']): number => front - LAP

export function besideShoes(cuts: Cut[], looks: Look[], heights: Float32Array[], { top, opening, open }: Collar, { body, outer }: { body: Float32Array; outer: Float32Array }): (Pick<ScanGarment, 'id' | 'slot' | 'layer' | 'label'> & { cuts: Cut[]; points: Float32Array }) | null {
  const shaft = top > SHAFT
  if (open || (!shaft && (top > BOOT || top < opening.front + 0.012))) return null
  const from = shaft ? shaftFrom(opening) : 0.045
  const kept = cuts.map((cut, part): Cut => {
    if (!isFoot(part) && !isLeg(part)) return cut
    const within = (i: number) => (shaft && isFoot(part) ? 0 : smoothstep(from - 0.004, from + 0.004, heights[part][i]))
    return { ...cut, mask: cut.mask.map((v, i) => (looks[part].roll.triangle[i] < 0 ? 0 : v * within(i))) }
  })
  return shaft ? { id: 'photo:shaft', slot: 'shoes', layer: 1.5, label: 'Shaft of the boots from the photo', cuts: kept, points: drawnIn(body, outer, from) } : { id: 'photo:socks', slot: 'socks', layer: 0, label: 'Socks from the photo', cuts: kept, points: outer }
}

/** A shaft that stood away from the ankle would look like trousers over a shoe. */
function drawnIn(body: Float32Array, outer: Float32Array, from: number): Float32Array {
  const out = outer.slice()
  for (let i = 0; i < out.length; i += 3) {
    if (outer[i + 1] > from + WIDEN) continue
    const far = Math.hypot(outer[i] - body[i], outer[i + 1] - body[i + 1], outer[i + 2] - body[i + 2])
    if (far <= CLOSE) {
      const room = lerp(Math.max(INSIDE, far), far, smoothstep(from + LAP, from + WIDEN, outer[i + 1])) / far
      if (far > 1e-4) for (let k = 0; k < 3; k++) out[i + k] = lerp(body[i + k], outer[i + k], room)
      continue
    }
    const share = lerp(CLOSE / far, 1, smoothstep(from + 0.012, from + WIDEN, outer[i + 1]))
    for (let k = 0; k < 3; k++) out[i + k] = lerp(body[i + k], outer[i + k], share)
  }
  return out
}

/** Up to this height the leg is asked whether it is in a boot. */
const SEEN = 0.26

/** Without feet in the photo, shoes are only known from the shafts of boots. */
export function shaftsSeen(looks: Look[], heights: Float32Array[], shoe: number): boolean {
  let [boot, all] = [0, 0]
  looks.forEach(({ known, label }, part) => {
    if (!isLeg(part)) return
    known.forEach((k, i) => {
      if (!k || heights[part][i] < BOOT || heights[part][i] > SEEN) return
      all++
      if (label[i] === shoe) boot++
    })
  })
  return boot > 0.5 * all && boot > 0
}
