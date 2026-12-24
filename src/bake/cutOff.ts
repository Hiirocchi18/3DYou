/**
 * A photo that ends above the hips does not show where a top ends. Left alone it would go on to the ragged border between
 * trunk and legs. It gets a level hem at the hip instead, below which plain trousers begin.
 */
import type { Back } from './back'
import type { Look } from './look'

/** Cells of the legs that the photo has to show for its own hem to count. */
const SHOWN = 300
/** Rows that the hem keeps to the end of the trunk, where a line can still be cut into it. */
const ABOVE = 9

type Rolled = { look: Pick<Look, 'roll' | 'known' | 'firm'>; back: Pick<Back, 'label' | 'tone'> }

/** Ends the garments `tops` at one height around the hip. Returns whether the photo was cut off. */
export function hemAtHip({ look: { roll, known, firm }, back: { label } }: Rolled, legs: Rolled[], tops: ReadonlySet<number>): boolean {
  let shown = 0
  for (const { look } of legs) for (const k of look.known) shown += k
  const { columns: W, rows: H, triangle } = roll
  if (shown > SHOWN || !tops.size) return false
  // the legs begin highest at the sides, and there the hem has to pass
  let end = H - 1
  for (let c = 0; c < W; c++) {
    let last = H - 1
    while (last > 0 && triangle[last * W + c] < 0) last--
    if (last > H >> 1) end = Math.min(end, last)
  }
  for (let i = (end - ABOVE) * W; i < W * H; i++) {
    if (!tops.has(label[i])) continue
    label[i] = -1
    known[i] = firm[i] = 0
  }
  for (const { look, back } of legs)
    back.label.forEach((l, i) => {
      if (!tops.has(l)) return
      back.label[i] = -1
      look.known[i] = look.firm[i] = 0
    })
  return true
}

/** Rows above the end of a leg at which plain trousers end, and those over which they begin on the trunk. */
const ANKLE = 14
const BELT = 60

/**
 * Trousers of which the photo shows no more than the waist go on down the legs, or they would end like torn shorts. `tone` is
 * their usual colour, linear.
 */
export function longLegs(trunk: Rolled, legs: Rolled[], trousers: number, tone: number[]): void {
  const { roll: { columns: W, rows: H }, known } = trunk.look
  let shown = 0
  for (const { look } of legs) for (const k of look.known) shown += k
  let waist = 0
  for (let i = Math.max(0, H - BELT) * W; i < W * H; i++) if (trunk.back.label[i] === trousers && known[i]) waist++
  if (shown > SHOWN || waist < SHOWN) return
  // below the hem of the top nothing stays open
  for (let i = Math.max(0, H - BELT) * W; i < W * H; i++) {
    if (trunk.back.label[i] !== -1 || known[i]) continue
    trunk.back.label[i] = trousers
    trunk.back.tone.set(tone, i * 3)
  }
  for (const { look: { roll }, back } of legs)
    for (let i = 0; i < roll.columns * (roll.rows - ANKLE); i++) {
      if (roll.triangle[i] < 0 || back.label[i] >= 0) continue
      back.label[i] = trousers
      back.tone.set(tone, i * 3)
    }
}
