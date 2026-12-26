/**
 * Where the visible part of a limb ends, the photo shows its cloth at a grazing angle: darker, bluer from the sky and mixed
 * with what lies behind. From the side this rim would be a line down the whole garment. Its tone therefore comes from
 * further inside, and its picture runs over into that of the hidden side.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { isLamp, sameDye } from './dye'
import { blur, type Look } from './look'
import type { Fill } from './quilt'

/** Width of the rim in cells, and of the soft border to the hidden side. */
const RIM = 18
const SOFT = 6
/** Difference of tone (Lab) from which on two places show two cloths. */
const OTHER = 25
/** Radius in cells around which the cloth further inside is averaged. */
const INSIDE = 16
/** Keeps the noise of black cloth from counting. */
const FLOOR = 0.006
/** How much brighter (in logs) a rim may be and still count as light. More is a stripe. */
const BRIGHTER = 0.4
/** Change of brightness within a centimetre from which on it is a seam. */
const EDGE = 0.55

/** For cells up to `reach` steps away from the marked ones: how many steps, and the marked cell they come from. */
export function ringsFrom(marked: ArrayLike<number>, open: (i: number) => boolean, W: number, H: number, reach: number): { steps: Uint8Array; from: Int32Array } {
  const steps = new Uint8Array(W * H)
  const from = new Int32Array(W * H).fill(-1)
  let front: number[] = []
  for (let i = 0; i < W * H; i++)
    if (marked[i]) {
      from[i] = i
      front.push(i)
    }
  for (let step = 1; step <= reach && front.length; step++) {
    const next: number[] = []
    for (const i of front) {
      const row = i - (i % W)
      for (const j of [row + ((i + 1) % W), row + ((i + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || from[j] >= 0 || !open(j)) continue
        from[j] = from[i]
        steps[j] = step
        next.push(j)
      }
    }
    front = next
  }
  return { steps, from }
}

/** Most that a lamp at the side bleaches cloth (in logs). */
const LAMP = 1.5

/**
 * Moves the odd tone of the rim from the own colour of a garment into its light. `kinds` tells which of its cloths each
 * cell shows: a jacket is not compared with the shirt in it.
 */
export function evenRim(look: Look, garment: number, kinds: Uint16Array | null = null): void {
  const { roll: { columns: W, rows: H }, known, label } = look
  const mine = Uint8Array.from(known, (k, i) => (k && label[i] === garment ? 1 : 0))
  const all = new Set(kinds ?? [])
  all.delete(0)
  if (!kinds || all.size < 2) return evenKind(look, mine)
  const { from } = ringsFrom(kinds.map((k, i) => (mine[i] ? k : 0)), (i) => mine[i] > 0, W, H, 2 * RIM)
  for (const kind of all) evenKind(look, mine.map((m, i) => (m && from[i] >= 0 && kinds[from[i]] === kind ? 1 : 0)))
}

function evenKind({ roll: { columns: W, rows: H, triangle }, known, own, lit, lab, drawn }: Look, mine: Uint8Array): void {
  if (mine.reduce((sum, m) => sum + m, 0) < 600) return
  const hidden = Uint8Array.from(known, (k, i) => (!k && triangle[i] >= 0 ? 1 : 0))
  const { steps } = ringsFrom(hidden, (i) => mine[i] > 0, W, H, RIM)
  const [near, inside] = [Float32Array.from(mine), Float32Array.from(mine, (m, i) => (m && !steps[i] ? 1 : 0))]
  const [some, much] = [blur(near, W, H, 1, 4), blur(inside, W, H, INSIDE)]
  const mean = (mask: Float32Array, amount: Float32Array, around: number, along: number, value = (o: number) => own[o]) =>
    [0, 1, 2].map((k) => {
      const sum = blur(mask.map((m, i) => (m ? Math.log(value(i * 3 + k) + FLOOR) : 0)), W, H, around, along)
      return sum.map((v, i) => (amount[i] > 1e-3 ? v / amount[i] : NaN))
    })
  const here = mean(near, some, 1, 4)
  // before its light was measured, which may have left an edge where the photo has none
  const seen = mean(near, some, 1, 4, (o) => (own[o] * lit[o]) / Math.max(0.05, drawn?.[o] ?? 1))
  const there = mean(inside, much, INSIDE, INSIDE)
  /** Largest change of brightness (in logs) within a centimetre on the way from a cell of the rim to the cloth inside. */
  const steepest = (i: number): number => {
    const row = i - (i % W)
    const deep = (d: number) => (mine[row + ((i + d) % W)] ? steps[row + ((i + d) % W)] || RIM + 1 : -1)
    const way = deep(4) >= deep(W - 4) ? 1 : W - 1
    let most = 0
    for (let n = 0; n <= RIM; n++) {
      const [p, q] = [n, n + 5].map((d) => row + (((i % W) + d * way) % W))
      if (!mine[q]) break
      for (const channel of seen) most = Math.max(most, Math.abs(channel[p] - channel[q]))
    }
    return most
  }
  // what this cloth looks like all over, because the inside can be bleached by a lamp as well
  const usual = here.map((m) => {
    const values = m.filter((v, i) => mine[i] && i % 5 === 0 && !Number.isNaN(v)).sort()
    return values[values.length >> 1] ?? 0
  })
  const off = (c: number[]) => Math.abs(c[0] + c[1] + c[2] - usual[0] - usual[1] - usual[2])
  for (let i = 0; i < W * H; i++) {
    if (!mine[i] || !steps[i] || Number.isNaN(there[0][i])) continue
    const a = here.map((m) => m[i])
    const deep = there.map((m) => m[i])
    const b = off(deep) > 0.9 ? usual : deep
    if (off(a) < off(b) && off(b) > 0.45) continue
    const brighter = a[0] + a[1] + a[2] - b[0] - b[1] - b[2]
    // no lamp makes black cloth white: that is the shirt in a black jacket
    if (brighter > 3 * LAMP) continue
    // deep shade between the legs is lit by the sky alone, and a lamp at the side bleaches slowly, while stripes have an edge
    if (brighter > 3 * BRIGHTER || !sameDye(a, b, 2.6, brighter < -1.5 ? 0.6 : 0.4)) if (brighter < 0 || steepest(i) > EDGE || !(isLamp(b, a) || sameDye(a, b, 1.2, 0.9))) continue
    const s = smoothstep(RIM, RIM / 3, steps[i])
    for (let k = 0; k < 3; k++) {
      const o = i * 3 + k
      const photo = own[o] * lit[o]
      own[o] = Math.min(0.95, Math.max(0.0015, own[o] * Math.exp(s * (b[k] - a[k]))))
      lit[o] = photo / own[o]
    }
    lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
  }
}

/** Lets the picture of the hidden side begin a little within the visible one, so that no border shows between them. */
export function softenRim({ roll: { columns: W, rows: H }, known, paint }: Look, label: Int8Array, fill: Fill, tone: Float32Array): void {
  const labOf = (i: number) => linearToLab(tone[i * 3], tone[i * 3 + 1], tone[i * 3 + 2])
  const hidden = Uint8Array.from(known, (k, i) => (!k && label[i] >= 0 && fill.share[i] > 0 && !fill.other[i] ? 1 : 0))
  const { steps, from } = ringsFrom(hidden, (i) => known[i] > 0 && label[i] >= 0, W, H, SOFT)
  for (let i = 0; i < W * H; i++) {
    const j = from[i]
    if (!steps[i] || label[i] !== label[j] || paint?.[i * 4 + 3]) continue
    const across = ((((i % W) - (j % W) + W / 2) % W) + W) % W - W / 2
    const down = ((i / W) | 0) - ((j / W) | 0)
    const mirrored = fill.flips[j] & 1
    const c = Math.round((((fill.c1[j] + (mirrored ? -across : across)) % W) + W) % W) % W
    const r = Math.round(fill.r1[j] + down)
    if (r < 0 || r >= H || !known[r * W + c] || label[r * W + c] !== label[i]) continue
    // a scarf ends where it ends: blended with the coat beside it, it would look like fog
    const [p, q] = [labOf(i), labOf(j)]
    if (Math.hypot(0.6 * (p[0] - q[0]), p[1] - q[1], p[2] - q[2]) > OTHER) continue
    fill.c2[i] = c
    fill.r2[i] = r
    fill.flips[i] = (fill.flips[i] & 1) | (mirrored << 1)
    fill.share[i] = smoothstep(0, SOFT + 1, steps[i])
  }
}
