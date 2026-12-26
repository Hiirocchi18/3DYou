/**
 * What hair and wide sleeves leave on the trunk around its openings.
 *
 * A wide sleeve hangs further out than the arm in it, and lies in front of the trunk in the photo. Its stripes, the shade in
 * it and the gap below the arm are then taken for the cloth of the trunk, which gets smears and black holes at the armpit.
 */
import type { Look } from './look'

/** Difference (Lab) from the plain cloth of the trunk from which on a cell is of something else. Shade counts half. */
const OTHER = 15
/** Largest share of such cells far from the sleeve: beyond it the cloth has a pattern of its own. */
const PLAIN = 0.09
/** Fewest cells of a stain, and cells around it that are mixed with it. */
const STAIN = 25
const RIM = 5

/** Takes what a sleeve leaves on plain cloth out of the trunk. `near` tells which cells lie close to a sleeve in the photo. Changes `known` and `firm`. */
export function withoutSleeveStains({ roll: { columns: W, rows: H }, known, firm, label, lab }: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'lab'>, near: Uint8Array, tops: ReadonlySet<number>): void {
  for (const g of tops) {
    const far: number[] = []
    for (let i = 0; i < known.length; i++) if (known[i] && label[i] === g && !near[i]) far.push(i)
    if (far.length < 1000) continue
    const usual = [0, 1, 2].map((k) => far.map((i) => lab[i * 3 + k]).sort((a, b) => a - b)[far.length >> 1])
    const odd = (i: number) => Math.hypot((lab[i * 3] - usual[0]) / 2, lab[i * 3 + 1] - usual[1], lab[i * 3 + 2] - usual[2]) > OTHER
    if (far.filter(odd).length > PLAIN * far.length) continue
    const seen = new Uint8Array(known.length)
    for (let start = 0; start < known.length; start++) {
      if (!near[start] || seen[start] || !known[start] || label[start] !== g || !odd(start)) continue
      const stain = [start]
      seen[start] = 1
      let open = 0
      for (let q = 0; q < stain.length; q++) {
        const c = stain[q] % W
        const row = stain[q] - c
        for (const j of [row + ((c + 1) % W), row + ((c + W - 1) % W), stain[q] - W, stain[q] + W]) {
          if (j < 0 || j >= known.length || !known[j]) open++
          if (j < 0 || j >= known.length || seen[j] || !near[j] || !known[j] || label[j] !== g || !odd(j)) continue
          seen[j] = 1
          stain.push(j)
        }
      }
      // a badge lies amid the cloth, but the sleeve ends what the photo shows of it
      if (stain.length < STAIN || open < Math.sqrt(stain.length)) continue
      for (const i of stain)
        for (let dr = -RIM; dr <= RIM; dr++)
          for (let dc = -RIM; dc <= RIM; dc++) {
            const r = Math.floor(i / W) + dr
            const j = r * W + (((i % W) + dc + W) % W)
            if (r >= 0 && r < H && label[j] === g) known[j] = firm[j] = 0
          }
    }
  }
}

/** Rows of the trunk that lie on the shoulders, and half the width in cells below which a tongue of cloth between hair is not trusted. */
const SHOULDERS = 60
const TONGUE = 4

/**
 * Between strands of hair and beside them the photo shows narrow tongues of cloth on the shoulders, dark from the hair around
 * them. They tell nothing, and would stand there as smudges. Not for tops with straps, which are as narrow. Changes `known` and `firm`.
 */
export function withoutTongues({ roll: { columns: W, rows: H }, known, firm, label }: Pick<Look, 'roll' | 'known' | 'firm' | 'label'>): void {
  const rows = Math.min(H, SHOULDERS + 3 * TONGUE)
  const wide = new Uint8Array(W * rows)
  for (let i = 0; i < wide.length; i++) {
    if (!known[i]) continue
    let whole = true
    for (let dr = -TONGUE; dr <= TONGUE && whole; dr++)
      for (let dc = -TONGUE; dc <= TONGUE && whole; dc++) {
        const r = Math.floor(i / W) + dr
        if (dr * dr + dc * dc <= TONGUE * TONGUE && r >= 0 && !known[r * W + (((i % W) + dc + W) % W)]) whole = false
      }
    if (!whole) continue
    for (let dr = -TONGUE - 1; dr <= TONGUE + 1; dr++)
      for (let dc = -TONGUE - 1; dc <= TONGUE + 1; dc++) {
        const r = Math.floor(i / W) + dr
        if (r >= 0 && r < rows) wide[r * W + (((i % W) + dc + W) % W)] = 1
      }
  }
  for (let i = 0; i < W * Math.min(H, SHOULDERS); i++) if (known[i] && label[i] >= 0 && !wide[i]) known[i] = firm[i] = 0
}
