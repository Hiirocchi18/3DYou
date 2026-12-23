/** What the clothes layer still has to add to a pair of shoes: the shaft of a tall boot, or the socks above low shoes. */
import type { ScanGarment } from '@/avatar/types'
import { isFoot, isLeg } from '@/fit/shell'
import { smoothstep } from '@/core/linalg'
import type { Cut } from './cuts'
import type { Look } from './look'
import { BOOT, type Collar } from './shoeCollar'

/** Boots that reach beyond this height get a shaft with the folds of the photo. */
const SHAFT = 0.21

export function besideShoes(cuts: Cut[], looks: Look[], heights: Float32Array[], { top, opening, open }: Collar): (Pick<ScanGarment, 'id' | 'slot' | 'layer' | 'label'> & { cuts: Cut[] }) | null {
  const shaft = top > SHAFT
  if (open || (!shaft && (top > BOOT || top < opening.front + 0.012))) return null
  const from = shaft ? opening.front - 0.035 : 0.045
  const kept = cuts.map((cut, part): Cut => {
    if (!isFoot(part) && !isLeg(part)) return cut
    const within = (i: number) => (shaft && isFoot(part) ? 0 : smoothstep(from - 0.004, from + 0.004, heights[part][i]))
    return { ...cut, mask: cut.mask.map((v, i) => (looks[part].roll.triangle[i] < 0 ? 0 : v * within(i))) }
  })
  return shaft ? { id: 'photo:shaft', slot: 'shoes', layer: 1, label: 'Shaft of the boots from the photo', cuts: kept } : { id: 'photo:socks', slot: 'socks', layer: 0, label: 'Socks from the photo', cuts: kept }
}
