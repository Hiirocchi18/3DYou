/**
 * Small things on a garment that have a colour of their own: a badge, a pocket square, a pin. The steps that tell dye from
 * light take them for a spot of coloured light, and in other light they would be gone. They get the light of the cloth
 * around them instead.
 */
import { linearToLab } from '@/core/image'
import { blur, type Look } from './look'
import { ringsFrom } from './rim'

/** Radii in cells of what a mark is compared with, and of the threads that are averaged before that. */
const AROUND = 24
const THREADS = 2
/** Difference in colour (Lab) from which a spot is no fold and no shade. */
const APART = 13
/** Change of colour across the border of a mark, over this many cells to both sides. Coloured light ends slowly. */
const SHARP = 9
const ACROSS = 4
/** Fewest and most cells of a mark. */
const SIZE = [40, 1500]
/** At the edge of what the photo shows colours mix: the shares of a mark that may lie this close to it and right beside it. */
const INSIDE = 7
const BESIDE = 2
const NEAR = 0.35
const TOUCHES = 0.05
/** Soft border around a mark, in cells. */
const BORDER = 3
const FLOOR = 0.006

type Part = Pick<Look, 'roll' | 'known' | 'label' | 'own' | 'lit' | 'lab' | 'marks'>

/** Finds the marks of a garment, `dots` are some that are known already, and returns how to give them their colour back after its light was told from its dye. */
export function keepMarks(look: Part, garment: number, dots: Uint8Array | null = null): () => void {
  const { roll: { columns: W, rows: H }, known, label, own, lit, lab } = look
  const mine = Float32Array.from(known, (k, i) => (k && label[i] === garment ? 1 : 0))
  if (mine.reduce((a, b) => a + b, 0) < 2000) return () => {}
  const mean = (mask: Float32Array, values: ArrayLike<number>, radius: number) => {
    const amount = blur(mask, W, H, radius)
    return [0, 1, 2].map((k) => blur(mask.map((m, i) => (m ? values[i * 3 + k] : 0)), W, H, radius).map((v, i) => (amount[i] > 1e-3 ? v / amount[i] : NaN)))
  }
  const before = own.slice()
  const [near, far] = [THREADS, AROUND].map((radius) => mean(mine, before, radius))
  const { from, steps: inside } = ringsFrom(mine.map((m) => 1 - m), (i) => mine[i] > 0, W, H, INSIDE)
  const tint = new Float32Array(mine.length * 2)
  const off = Float32Array.from(mine, (m, i) => {
    if (!m || Number.isNaN(near[0][i])) return 0
    const [a, b] = [near, far].map((c) => linearToLab(c[0][i], c[1][i], c[2][i]))
    tint.set([a[1], a[2]], i * 2)
    return Math.hypot(a[1] - b[1], a[2] - b[2])
  })
  // stripes differ from their surroundings everywhere
  const usual = off.filter((_, i) => mine[i] && i % 7 === 0).sort()
  const least = APART + 1.5 * usual[usual.length >> 1]
  const odd = Uint8Array.from(off, (v) => (v > least ? 1 : 0))
  const step = (i: number, j: number) => (j < 0 || j >= mine.length || !mine[i] || !mine[j] ? 0 : Math.hypot(tint[i * 2] - tint[j * 2], tint[i * 2 + 1] - tint[j * 2 + 1]))
  const marks = dots?.slice() ?? new Uint8Array(mine.length)
  const seen = new Uint8Array(mine.length)
  for (let start = 0; start < odd.length; start++) {
    if (!odd[start] || seen[start]) continue
    const group = [start]
    seen[start] = 1
    let [rim, touch, border, sharp] = [0, 0, 0, 0]
    for (let q = 0; q < group.length; q++) {
      const i = group[q]
      if (from[i] >= 0) rim++
      if (from[i] >= 0 && inside[i] <= BESIDE) touch++
      const row = i - (i % W)
      const beside = [row + ((i + 1) % W), row + ((i + W - 1) % W), i - W, i + W]
      if (beside.some((j) => !odd[j])) {
        border++
        const [left, right] = [W - ACROSS, ACROSS].map((d) => row + ((i + d) % W))
        if (Math.max(step(i, left), step(i, right), step(i, i - ACROSS * W), step(i, i + ACROSS * W)) > SHARP) sharp++
      }
      for (const j of beside) {
        if (j < 0 || j >= odd.length || !odd[j] || seen[j]) continue
        seen[j] = 1
        group.push(j)
      }
    }
    if (group.length < SIZE[0] || group.length > SIZE[1] || rim > NEAR * group.length || touch > TOUCHES * group.length || sharp < 0.6 * border) continue
    for (const i of group) marks[i] = 1
  }
  if (!marks.includes(1)) return () => {}
  const { from: mark, steps } = ringsFrom(marks, (i) => mine[i] > 0, W, H, 2 * BORDER)
  const cloth = mine.map((m, i) => (m && mark[i] < 0 ? 1 : 0))
  look.marks ??= new Uint8Array(mine.length)
  for (let i = 0; i < mine.length; i++) if (mark[i] >= 0) look.marks[i] = 1
  return () => {
    const change = mean(cloth, own.map((v, o) => Math.log((v + FLOOR) / (before[o] + FLOOR))), AROUND >> 1)
    for (let i = 0; i < mine.length; i++) {
      if (mark[i] < 0 || Number.isNaN(change[0][i])) continue
      const share = Math.min(1, 2 - steps[i] / BORDER)
      for (let k = 0; k < 3; k++) {
        const o = i * 3 + k
        const photo = own[o] * lit[o]
        const kept = Math.min(0.95, Math.max(0.0015, before[o] * Math.exp(change[k][i])))
        own[o] += (kept - own[o]) * share
        lit[o] = photo / own[o]
      }
      lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
    }
  }
}
