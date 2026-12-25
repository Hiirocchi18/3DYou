/** The hem of a shirt is a calm curve. Creases, hands and the border between two parts of the mesh leave waves and steps in it. */
import type { Back } from './back'
import { levelRing } from './belt'
import type { Look } from './look'

/** Columns over which the hem is evened out, and the rows by which its neighbours may differ to be the same hem. */
const WIDE = 14
const SAME = 14
/** Rows by which it may miss the photo where that shows it, and elsewhere. */
const SEEN = 5
const HIDDEN = 12

/** The hem (row below the last one per column, NaN for none) as a calm curve. The front edge of a jacket stays a step. */
export function calmLine(hem: Float32Array): Float32Array {
  const W = hem.length
  let line = hem
  for (let round = 0; round < 2; round++)
    line = line.map((r, c) => {
      let [sum, weight] = [0, 0]
      for (let d = -2 * WIDE; d <= 2 * WIDE; d++) {
        const q = line[(c + d + W) % W]
        if (Number.isNaN(q)) continue
        const w = Math.exp(-(d * d) / (2 * (WIDE / 2) ** 2)) * Math.max(0, 1 - ((q - r) / SAME) ** 2)
        sum += w * q
        weight += w
      }
      return weight ? sum / weight : r
    })
  return line
}

/** Evens out where a garment ends on the trunk above another one. `over` tells which garment lies over which. */
export function calmHem({ roll: { columns: W, rows: H, triangle }, known, firm }: Pick<Look, 'roll' | 'known' | 'firm'>, { label, tone }: Pick<Back, 'label' | 'tone'>, over: (upper: number, lower: number) => boolean): void {
  const hem = new Float32Array(W).fill(NaN)
  for (let c = 0; c < W; c++)
    for (let r = H - 1; r > H >> 1; r--) {
      const [upper, lower] = [label[(r - 1) * W + c], label[r * W + c]]
      if (upper < 0 || lower < 0 || upper === lower) continue
      if (over(upper, lower)) hem[c] = r
      break
    }
  if (hem.filter((r) => !Number.isNaN(r)).length < 40) return
  calmLine(hem).forEach((line, c) => {
    if (Number.isNaN(hem[c])) return
    const old = hem[c]
    const most = known[old * W + c] || known[(old - 1) * W + c] ? SEEN : HIDDEN
    const now = Math.round(Math.min(old + most, Math.max(old - most, line)))
    const from = (now > old ? old - 1 : old) * W + c
    for (let r = Math.min(now, old); r < Math.max(now, old) && r < H; r++) {
      const i = r * W + c
      if (triangle[i] < 0 || label[i] < 0) continue
      label[i] = label[from]
      known[i] = firm[i] = 0
      for (let k = 0; k < 3; k++) tone[i * 3 + k] = tone[from * 3 + k]
    }
  })
}

/** Rows by which the end of a trouser leg may miss a level line in the middle to be one, and the most that it is moved. */
const LEVEL = 9
const MOVE = 22

/** Trouser legs end in a level ring around the ankle, without notches where a sock, a lace or the road was taken for them. */
export function levelCuff({ roll: { columns: W, rows: H, triangle }, known, firm }: Pick<Look, 'roll' | 'known' | 'firm'>, { label, tone }: Pick<Back, 'label' | 'tone'>, garment: number): void {
  const end = new Float32Array(W).fill(NaN)
  let there = 0
  for (let c = 0; c < W; c++)
    for (let r = H - 1; r > H * 0.55; r--)
      if (label[r * W + c] === garment) {
        end[c] = r + 1
        there++
        break
      }
  if (there < 0.8 * W) return
  const ring = levelRing(end)
  const off = [...end].flatMap((r, c) => (Number.isNaN(r) ? [] : [Math.abs(r - ring[c])])).sort((a, b) => a - b)
  if (off[off.length >> 1] > LEVEL || off[Math.floor(off.length * 0.8)] > 2 * LEVEL) return
  for (let c = 0; c < W; c++) {
    if (Number.isNaN(end[c])) continue
    const old = end[c]
    const now = Math.min(H, Math.round(Math.min(old + MOVE, Math.max(old - MOVE, ring[c]))))
    const below = old < H ? label[old * W + c] : -1
    const last = (old - 1) * W + c
    for (let r = Math.min(old, now); r < Math.max(old, now); r++) {
      const i = r * W + c
      if (triangle[i] < 0) continue
      label[i] = now > old ? garment : below < 0 ? -1 : below
      known[i] = firm[i] = 0
      const from = now > old ? last : Math.min(H - 1, old) * W + c
      for (let k = 0; k < 3; k++) tone[i * 3 + k] = tone[from * 3 + k]
    }
  }
}
