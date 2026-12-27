/**
 * Where a fitted leg is a little wider than the one in the photo, its side shows the floor or the wall: a yellow line of the
 * road on blue jeans. The networks tell that only roughly, but its colour is nowhere else on the trousers.
 */
import { isLeg } from '@/fit/shell'
import { piecesOf } from './borders'
import type { Look } from './look'

/** Least difference in hue (a and b of Lab) from the usual cloth, and that up to which two places have the same colour. */
const OTHER = 30
const SAME = 18
/** Least strength of its colour: torn threads and worn places are pale. */
const DYED = 14
/** Fewest cells of such a place, the largest share of the cloth of a leg, and the largest share of its rows: a stripe of the cloth is longer. */
const FEW = 25
const PART = 0.14
const TALL = 0.45
/** Cells around it that mix it with the cloth. */
const EDGE = 3

type Part = Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'hint' | 'lab'>

/** Forgets places at the side of the legs that show something behind the person. Returns how many cells. */
export function withoutGround(looks: Part[], garment: number): number {
  const legs = looks.filter(({ roll }) => isLeg(roll.part))
  const cloth = legs.map(({ known, label }) => Array.from(known.keys()).filter((i) => known[i] && label[i] === garment))
  const all = cloth.reduce((n, list) => n + list.length, 0)
  if (all < 500) return 0
  const [a, b] = [1, 2].map((k) => legs.flatMap(({ lab }, n) => cloth[n].map((i) => lab[i * 3 + k])).sort((p, q) => p - q)[all >> 1])
  let gone = 0
  legs.forEach(({ roll: { columns: W, rows: H }, known, firm, label, hint, lab }, n) => {
    const strange = new Uint8Array(known.length)
    for (const i of cloth[n]) if (Math.hypot(lab[i * 3 + 1] - a, lab[i * 3 + 2] - b) > OTHER && Math.hypot(lab[i * 3 + 1], lab[i * 3 + 2]) > DYED) strange[i] = 1
    for (const { cells, top } of piecesOf(strange, new Int8Array(strange.length), W, H).areas) {
      if (cells.length < FEW || cells.length > PART * cloth[n].length) continue
      const low = cells.reduce((r, i) => Math.max(r, Math.floor(i / W)), 0)
      const open = cells.filter((i) => [1, W - 1].some((d) => !known[i - (i % W) + ((i + d) % W)])).length
      if (low - top > TALL * H || open < 0.3 * (low - top + 1)) continue
      const [c, d] = [1, 2].map((k) => cells.reduce((sum, i) => sum + lab[i * 3 + k], 0) / cells.length)
      const own = new Set(cells)
      // a patch or a stripe of the cloth itself comes back in other places
      const again = legs.reduce((sum, leg, m) => sum + cloth[m].filter((i) => !(m === n && own.has(i)) && Math.hypot(leg.lab[i * 3 + 1] - c, leg.lab[i * 3 + 2] - d) < SAME).length, 0)
      if (again > 0.5 * cells.length) continue
      for (const i of cells)
        for (let dr = -EDGE; dr <= EDGE; dr++)
          for (let dc = -EDGE; dc <= EDGE; dc++) {
            const j = i + dr * W - (i % W) + (((i % W) + dc + W) % W)
            if (j < 0 || j >= known.length || !known[j] || label[j] !== garment) continue
            known[j] = firm[j] = 0
            if (hint) hint[j] = 0
            gone++
          }
    }
  })
  return gone
}

/** Share of what is seen of the other leg below which only scraps of a leg are seen, the difference (Lab) that makes a cell another colour, and the share of such cells. */
const SCRAPS = 0.25
const STRANGE = 20
const MANY = 0.25
/** Share of what is seen of the other leg up to which the skin that shows on this one is that of its ankle or a mistake: nobody wears one trouser leg. */
const BARE = 0.3

/** Whether a garment has two legs. A skirt has none, but below an open coat, which has the shape of one, trousers go down both. */
export const onBothLegs = (slot: string, skirt: { coat?: boolean } | null): boolean => slot === 'bottom' && (!skirt || !!skirt.coat)

/**
 * Of a leg behind the other one the photo shows a few scraps, half of them in deep shadow. Laid out all around the leg they
 * become a pattern that the trousers do not have, and a leg that it does not show at all would stay bare, so the leg is made from the cloth of the other one (`mirrorSleeve`). Marks it as `behind`.
 */
export function hiddenLeg(looks: (Part & Pick<Look, 'behind'>)[], garment: number): boolean {
  const legs = looks.filter(({ roll }) => isLeg(roll.part))
  if (legs.length !== 2) return false
  const cloth = legs.map(({ known, label }) => Array.from(known.keys()).filter((i) => known[i] && label[i] === garment))
  const few = cloth[0].length < cloth[1].length ? 0 : 1
  const [scraps, whole] = [cloth[few], cloth[1 - few]]
  if (whole.length < 2000 || scraps.length > SCRAPS * whole.length) return false
  const skin = legs[few].label.reduce((n, l, i) => n + (l < 0 && legs[few].known[i] ? 1 : 0), 0)
  if (skin > BARE * whole.length) return false
  const usual = [0, 1, 2].map((k) => whole.map((i) => legs[1 - few].lab[i * 3 + k]).sort((p, q) => p - q)[whole.length >> 1])
  const { known, firm, hint, lab } = legs[few]
  if (scraps.length > SCRAPS * 0.2 * whole.length && scraps.filter((i) => Math.hypot(...usual.map((v, k) => lab[i * 3 + k] - v)) > STRANGE).length < MANY * scraps.length) return false
  for (const i of scraps) known[i] = firm[i] = 0
  if (hint) for (let i = 0; i < hint.length; i++) if (hint[i] === garment + 1) hint[i] = 0
  legs[few].behind = true
  return true
}
