/**
 * The strap of a bag. The networks name the bag itself, but its strap across the chest counts as cloth and would leave a dark
 * smear there. It is one narrow line in the colour of the bag that goes up from it to the shoulder, maybe below a hand or hair.
 */
import { linearToLab, srgbToLinear } from '@/core/image'
import type { View } from '@/photo/types'

/** Widest strap, and the shortest piece of it that proves one, in metres. */
const WIDE = 0.045
const LONG = 0.1
/** How far to the side of the bag it may begin, and how far away cloth tells its own colour. */
const ASIDE = 0.1
const NEAR = 0.1
/** Share of the line on cloth that has to look like the bag, and how different from the cloth that is. */
const WHOLE = 0.75
const CLEAR = 16

const apart = (lab: Float32Array, i: number, b: ArrayLike<number>) => Math.hypot((lab[i * 3] - b[0]) * 0.5, lab[i * 3 + 1] - b[1], lab[i * 3 + 2] - b[2])

/**
 * Pixels of the strap above a thing with the pixels `bag` and the usual colour `own` (Lab). `top` is the highest row in which a strap
 * can lie, `scale` pixels per metre.
 */
export function strapAbove({ size, image, classes: { clothes, other, bodySkin, faceSkin, hair } }: Pick<View, 'size' | 'image' | 'classes'>, bag: number[], own: number[], top: number, scale: number): number[] {
  let [first, left, right] = [size, size, 0]
  for (const i of bag) {
    first = Math.min(first, (i / size) | 0)
    left = Math.min(left, i % size)
    right = Math.max(right, i % size)
  }
  const side = Math.round(ASIDE * scale)
  const rows = first - Math.max(0, Math.round(top))
  if (rows < LONG * scale) return []
  // it may lean to the middle of the body by as much as it goes up
  const [x0, x1] = [Math.max(1, left - side - (rows >> 1)), Math.min(size - 2, right + side + (rows >> 1))]
  const W = x1 - x0 + 1
  const score = new Float32Array(rows * W).fill(-1e6)
  const from = new Int8Array(rows * W)
  /** 1 like the bag on cloth, 2 cloth, 0 what may hide a strap. */
  const kind = new Uint8Array(rows * W)
  const lab = new Float32Array(W * 3)
  const wide = Math.max(2, Math.round(WIDE * scale))
  const reach = Math.round(NEAR * scale)
  let best = [0, -1]
  for (let r = 0; r < rows; r++) {
    const row = (first - 1 - r) * size + x0
    const worn = (x: number) => clothes.data[row + x] + other.data[row + x] > 0.5
    for (let x = 0; x < W; x++) {
      const [a, b, c] = [0, 1, 2].map((k) => srgbToLinear(image.data[(row + x) * 4 + k] / 255))
      lab.set(linearToLab(a, b, c), x * 3)
    }
    // the cloth beside every place, in steps, because it changes slowly
    const step = Math.max(1, reach >> 2)
    const usual: (number[] | null)[] = []
    for (let x = 0; x < W + step; x += step) {
      const some: number[] = []
      for (let q = Math.max(0, x - reach); q < Math.min(W, x + reach); q += 2) if (worn(q)) some.push(q)
      usual.push(some.length < 8 ? null : [0, 1, 2].map((k) => some.map((q) => lab[q * 3 + k]).sort((p, q) => p - q)[some.length >> 1]))
    }
    for (let x = 0; x < W; x++) {
      const i = r * W + x
      const cloth = usual[Math.round(x / step)]
      const covered = bodySkin.data[row + x] + faceSkin.data[row + x] > 0.4 || hair.data[row + x] > 0.4
      if (covered) kind[i] = 0
      else if (!worn(x) || !cloth) kind[i] = 3
      else kind[i] = apart(lab, x, own) < 0.6 * apart(lab, x, cloth) && apart(lab, x, cloth) > CLEAR * 0.6 ? 1 : 2
      const gain = [-0.15, 1, -2, -3][kind[i]]
      let most = r === 0 && x + x0 > left - side && x + x0 < right + side ? 0 : -1e6
      if (r > 0)
        for (let d = -1; d <= 1; d++) {
          const j = x + d < 0 || x + d >= W ? -1 : (r - 1) * W + x + d
          // straight lines first
          const value = j < 0 ? -1e6 : score[j] - (d ? 0.05 : 0)
          if (value > most) [most, from[i]] = [value, d]
        }
      score[i] = most + gain
      if (score[i] > best[0]) best = [score[i], i]
    }
  }
  if (best[1] < 0) return []
  const line: number[] = []
  for (let i = best[1]; ; i += from[i] - W) {
    line.push(i)
    if (i < W) break
  }
  const seen = line.filter((i) => kind[i] === 1 || kind[i] === 2)
  const like = seen.filter((i) => kind[i] === 1)
  if (like.length < LONG * scale || like.length < WHOLE * seen.length) return []
  // everything around the line that looks like it, as long as that is narrow
  const out: number[] = []
  let broad = 0
  for (const i of like) {
    const start = i - (i % W)
    let [a, b] = [i, i]
    while (a > start && kind[a - 1] === 1) a--
    while (b < start + W - 1 && kind[b + 1] === 1) b++
    if (b - a >= wide) broad++
    else for (let j = a; j <= b; j++) out.push((first - 1 - ((j / W) | 0)) * size + x0 + (j % W))
  }
  return broad > 0.3 * like.length ? [] : out
}

/** How far from the armhole the strap of a backpack may lie, how wide it is, and how far down from the shoulder it is looked for, in metres. */
const BESIDE = 0.09
const BROAD = [0.018, 0.085]
const DOWN = 0.3
/** Cloth that has to show on both sides of it, and the shortest piece that proves one, in metres. */
const MARGIN = 0.012
const TALL = 0.13
/** The length of it, in metres, that stands out without any doubt. */
const SURE = 0.045
/** Least difference in hue (Lab) from the jacket, and the most within the strap. */
const HUE = 5.2
const SAME = 8
/** Lightness (Lab) from which a hue means something. */
const DARK = 14
/** Most rows (metres) that a buckle or a shadow may interrupt it. */
const GAP = 0.02
/** How far it is followed over the shoulder, in metres. */
const OVER = 0.09
/** What belongs to it on both sides, in metres. */
const EDGES = 0.012
/** Mean change from row to row below which there is no photo. */
const STILL = 0.7

const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0

/**
 * The straps of a backpack that is hidden behind the person: bands in another hue than the jacket that come down from the shoulders
 * beside the armholes. `side` tells trunk (1) and arms per pixel, `down` how far below the shoulders it lies, in metres.
 */
export function backpackStraps({ size, image, classes: { clothes, bodySkin, hair } }: Pick<View, 'size' | 'image' | 'classes'>, side: Uint8Array, down: (i: number) => number, scale: number): number[] {
  const worn = (i: number) => clothes.data[i] > 0.6 && bodySkin.data[i] < 0.2 && hair.data[i] < 0.2
  const hue = (i: number) => {
    const c = [0, 0, 0]
    for (const j of [i - 3, i, i + 3, i - 3 * size, i + 3 * size, i - 6 * size, i + 6 * size]) for (let k = 0; k < 3; k++) c[k] += srgbToLinear((image.data[j * 4 + k] || 0) / 255) / 7
    return linearToLab(c[0], c[1], c[2])
  }
  const out: number[] = []
  for (const arm of [2, 3]) {
    const rows: { y: number; edge: number }[] = []
    for (let y = 3; y < size - 3; y++) {
      // below the photo its last row goes on, and shows nothing
      let change = 0
      for (let o = y * size * 4; o < (y + 1) * size * 4; o++) change += Math.abs(image.data[o] - image.data[o - size * 4])
      if (change < STILL * size * 4) continue
      let edge = -1
      let depth = NaN
      for (let x = 3; x < size - 4 && edge < 0; x++) {
        const i = y * size + x
        if ((side[i] === 1 && side[i + 1] === arm) || (side[i] === arm && side[i + 1] === 1)) [edge, depth] = [x, down(side[i] === 1 ? i : i + 1)]
      }
      if (edge >= 0 && depth > -0.08 && depth < DOWN) rows.push({ y, edge })
    }
    if (rows.length < TALL * scale) continue
    const reach = Math.round(BESIDE * scale)
    // the jacket on both sides further away, which may lie in the light on one of them
    const usual = [-1, 1].map((way) => {
      const list: { y: number; c: number[] }[] = []
      for (const { y, edge } of rows)
        for (let d = Math.round(reach * 1.1); d < reach * 2.2; d += 4) {
          const x = edge + way * d
          if (x > 3 && x < size - 3 && worn(y * size + x)) list.push({ y, c: hue(y * size + x) })
        }
      const tones = [1, 2].map((k) => middle(list.map(({ c }) => c[k])))
      // black cloth has no hue
      if (middle(list.map(({ c }) => c[0])) < DARK) return null
      // a print or plaid has no hue of its own to tell anything from
      return list.length < 30 || middle(list.map(({ c }) => Math.hypot(c[1] - tones[0], c[2] - tones[1]))) > HUE / 2 ? null : tones
    })
    const [one, two] = usual
    // a band between two garments is the lapel of one of them
    if (!one || !two || Math.hypot(one[0] - two[0], one[1] - two[1]) > HUE) continue
    // bands go on from row to row, and the one that is seen longest is it
    const bands: { y: number; from: number; to: number; colour: number[] }[][] = []
    const off = Math.round(MARGIN * scale)
    const odd = (x: number, y: number) => {
      if (x < 3 || x >= size - 3 || !worn(y * size + x)) return null
      const c = hue(y * size + x)
      const far = [one, two].map((u) => Math.hypot(c[1] - u[0], c[2] - u[1]))
      return Math.max(...far) > HUE && Math.min(...far) > HUE / 2 ? c : null
    }
    for (const { y, edge } of rows) {
      for (let x = edge - reach; x <= edge + reach; x++) {
        const from = x
        const colours: number[][] = []
        for (let c = odd(x, y); c && x <= edge + 2 * reach; c = odd(++x, y)) colours.push(c)
        if (x - from < BROAD[0] * scale || x - from > BROAD[1] * scale) continue
        if (![from - off, x + off].every((q) => q > 3 && q < size - 3 && worn(y * size + q))) continue
        const run = { y, from, to: x, colour: [0, 1, 2].map((k) => middle(colours.map((c) => c[k]))) }
        const on = bands.filter((band) => {
          const last = band[band.length - 1]
          return last.y < y && y - last.y <= GAP * scale && from < last.to && x > last.from
        })
        if (on.length) on.reduce((m, band) => (band.length > m.length ? band : m)).push(run)
        else bands.push([run])
      }
    }
    const sure = bands.reduce((m, band) => (band.length > m.length ? band : m), [])
    if (sure.length < SURE * scale) continue
    const own = [0, 1, 2].map((k) => middle(sure.map((r) => r.colour[k])))
    if (own[0] < DARK || middle(sure.map((r) => Math.hypot(r.colour[1] - own[1], r.colour[2] - own[2]))) > SAME / 2) continue
    // where it lies in the shade it goes on as wide as it was, through what still looks like it rather than like the jacket
    const wide = middle(sure.map((r) => r.to - r.from))
    const like = (x: number, y: number) => {
      if (x < 3 || x >= size - 3 || !worn(y * size + x)) return 0
      const c = hue(y * size + x)
      const near = Math.hypot(c[1] - own[1], c[2] - own[2])
      return near < Math.min(...[one, two].map((u) => Math.hypot(c[1] - u[0], c[2] - u[1]))) ? 1 : 0
    }
    const strap = sure.map(({ y, from, to }) => ({ y, from, to }))
    const known = new Set(rows.map(({ y }) => y))
    for (const way of [-1, 1]) {
      let { y, from } = strap.reduce((m, r) => ((r.y - m.y) * way > 0 ? r : m))
      let missed = 0
      while (missed <= GAP * scale && known.has((y += way))) {
        const row = Array.from({ length: wide + 6 }, (_, k) => like(from - 3 + k, y))
        const shares = Array.from({ length: 7 }, (_, d) => row.slice(d, d + wide).reduce<number>((sum, v) => sum + v, 0) / wide - Math.abs(d - 3) / 100)
        const best = shares.indexOf(Math.max(...shares))
        if (shares[best] < 0.55) missed++
        else {
          missed = 0
          from += best - 3
          strap.push({ y, from, to: from + wide })
        }
      }
    }
    if (strap.length < TALL * scale * 0.8) continue
    // its edges lie in their own shadow
    const rim = Math.round(EDGES * scale)
    for (const { y, from, to } of strap) for (let x = Math.max(0, from - rim); x < Math.min(size, to + rim); x++) out.push(y * size + x)
    // over the shoulder it turns to the back, and is no band across the rows any more
    const top = strap.reduce((m, r) => (r.y < m.y ? r : m))
    const over = Array.from({ length: top.to - top.from }, (_, k) => top.y * size + top.from + k)
    const met = new Set(over)
    for (const i of over)
      for (const j of [i - 1, i + 1, i - size]) {
        const [x, y] = [j % size, Math.floor(j / size)]
        if (met.has(j) || y < 7 || y > top.y || top.y - y > OVER * scale || Math.abs(x - top.from) > OVER * scale || !like(x, y)) continue
        met.add(j)
        over.push(j)
      }
    out.push(...over)
  }
  return out
}
