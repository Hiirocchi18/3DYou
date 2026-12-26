/**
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
export function withoutSleeveStains({ roll: { columns: W, rows: H, triangle }, known, firm, label, lab }: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'lab'>, near: Uint8Array, tops: ReadonlySet<number>): void {
  // a sleeve hangs from the lower half of the armhole down. What is odd further up is the band of a neckline
  let [first, last] = [0, 0]
  for (let i = W; i < known.length * 0.6; i++) {
    if (!first && triangle[i] < 0 && triangle[i - W] >= 0) first = i
    if (first && triangle[i] >= 0 && triangle[i - W] < 0) last = i
  }
  const from = W * Math.floor((first + last) / 2 / W)
  for (const g of tops) {
    const far: number[] = []
    for (let i = 0; i < known.length; i++) if (known[i] && label[i] === g && !near[i]) far.push(i)
    if (far.length < 1000) continue
    const usual = [0, 1, 2].map((k) => far.map((i) => lab[i * 3 + k]).sort((a, b) => a - b)[far.length >> 1])
    const odd = (i: number) => Math.hypot((lab[i * 3] - usual[0]) / 2, lab[i * 3 + 1] - usual[1], lab[i * 3 + 2] - usual[2]) > OTHER
    if (far.filter(odd).length > PLAIN * far.length) continue
    const seen = new Uint8Array(known.length)
    for (let start = from; start < known.length; start++) {
      if (!near[start] || seen[start] || !known[start] || label[start] !== g || !odd(start)) continue
      const stain = [start]
      seen[start] = 1
      let open = 0
      for (let q = 0; q < stain.length; q++) {
        const c = stain[q] % W
        const row = stain[q] - c
        for (const j of [row + ((c + 1) % W), row + ((c + W - 1) % W), stain[q] - W, stain[q] + W]) {
          if (j < 0 || j >= known.length || !known[j]) open++
          if (j < from || j >= known.length || seen[j] || !near[j] || !known[j] || label[j] !== g || !odd(j)) continue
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
