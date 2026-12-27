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

const FOREARMS = new Set([BONE.lowerarm_l, BONE.lowerarm_r])
const THIGHS = new Set([BONE.thigh_l, BONE.thigh_r])
const known = new WeakMap<ScanGarment, boolean>()

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0

function measure({ slot, offsets, bones, weights }: ScanGarment): boolean {
  if (slot !== 'top' && slot !== 'dress') return false
  const chest: number[] = []
  const thighs: number[] = []
  let sleeves = 0
  for (let i = 0; i < offsets.length / 3; i++) {
    let most = 0
    for (let k = 1; k < 4; k++) if (weights[i * 4 + k] > weights[i * 4 + most]) most = k
    const bone = bones[i * 4 + most]
    const away = () => Math.hypot(offsets[i * 3], offsets[i * 3 + 1], offsets[i * 3 + 2])
    if (FOREARMS.has(bone)) sleeves++
    else if (THIGHS.has(bone)) thighs.push(away())
    else if (bone === BONE.spine_03) chest.push(away())
  }
  return sleeves > MANY && thighs.length > MANY && middle(thighs) > HANGS && middle(chest) > PADDED
}

export function isCoat(garment: ScanGarment): boolean {
  const before = known.get(garment)
  if (before !== undefined) return before
  const coat = measure(garment)
  known.set(garment, coat)
  return coat
}
