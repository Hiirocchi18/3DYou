/**
 * Whether a piece from a photo is a coat or a jacket. The photo gives everything above the trousers as one piece, a shirt as
 * well as a jacket with the shirt in it, and only the first can be worn under another jacket.
 */
import type { ScanGarment } from '@/avatar/types'
import { BONE } from '@/body/skeleton'

/** Coats hang below the hips and stand this far away there, and on the chest, in metres. Shirts and dresses lie at 5 to 12 mm. */
const HANGS = 0.018
const PADDED = 0.012
/** Points of a sleeve below the elbow, and of cloth beside the thighs, that count as more than an edge. */
const MANY = 500
/** Trousers and tights lie at 6 to 21 mm on the thighs. What stands further off and still reaches the shins has the hem of a coat in it. */
const TORN = 0.03

const CHEST = new Set([BONE.spine_03])
const FOREARMS = new Set([BONE.lowerarm_l, BONE.lowerarm_r])
const THIGHS = new Set([BONE.thigh_l, BONE.thigh_r])
const CALVES = new Set([BONE.calf_l, BONE.calf_r])

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0

/** How far the cloth is from the skin, for the points that follow each bone most. */
function distances({ offsets, bones, weights }: ScanGarment): (on: ReadonlySet<number>) => number[] {
  const byBone = new Map<number, number[]>()
  for (let i = 0; i < offsets.length / 3; i++) {
    let most = 0
    for (let k = 1; k < 4; k++) if (weights[i * 4 + k] > weights[i * 4 + most]) most = k
    const bone = bones[i * 4 + most]
    const away = Math.hypot(offsets[i * 3], offsets[i * 3 + 1], offsets[i * 3 + 2])
    const list = byBone.get(bone)
    if (list) list.push(away)
    else byBone.set(bone, [away])
  }
  return (on) => [...on].flatMap((bone) => byBone.get(bone) ?? [])
}

/** Measuring goes over every point, so each piece is measured once. */
function once(measure: (garment: ScanGarment) => boolean): (garment: ScanGarment) => boolean {
  const known = new WeakMap<ScanGarment, boolean>()
  return (garment) => {
    const before = known.get(garment)
    if (before !== undefined) return before
    const answer = measure(garment)
    known.set(garment, answer)
    return answer
  }
}

export const isCoat = once((garment) => {
  if (garment.slot !== 'top' && garment.slot !== 'dress') return false
  const on = distances(garment)
  const thighs = on(THIGHS)
  return on(FOREARMS).length > MANY && thighs.length > MANY && middle(thighs) > HANGS && middle(on(CHEST)) > PADDED
})

/** Whether what is worn below a coat was cut out of the photo together with the hem of the coat. It looks right only below it. */
export const tornByCoat = once((garment) => {
  if (garment.slot !== 'bottom') return false
  const on = distances(garment)
  const thighs = on(THIGHS)
  return on(CALVES).length > MANY && thighs.length > MANY && middle(thighs) > TORN
})
