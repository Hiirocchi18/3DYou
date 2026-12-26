/**
 * Tells the dye of a cloth from the light that falls on it. What the photo's smooth light does not explain (a lamp at
 * the side, the glow of an arm on white cotton, the shadow of a bag) changes slowly across the cloth, while seams,
 * stripes and blocks of colour have sharp borders. Everything slow therefore moves from the own colour into the
 * light, with one exception: indigo fades where it is worn, so a slow change along its own dye stays in the cloth.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { isLeg, LEG_L, TRUNK } from '@/fit/shell'
import { innerAreas } from './inner'
import { cluster } from './light'
import { blur, type Look } from './look'

/** Colours a garment is divided into before borders are judged. */
const KINDS = 5
/** Cells over which weave and small folds are averaged before that, and cells across which a border is judged. */
const CALM = 3
const STEP = 14
/** Share of the difference between two colours that is crossed within `STEP` where one cloth is sewn to another. */
const SHARP = 0.62
/** Colours as close as this (in Lab, lightness x 0.6) are one cloth, however sharp the border. */
const CLOSE = 10
/** Largest difference in how much the brightness varies from thread to thread (in logs) within one cloth. */
const ROUGH = 0.14
/** Radius in cells of what counts as slow: about five centimetres in all. */
const SLOW = 12
/** Contrast (in logs) from which a difference in brightness is the border of a shadow and no fold. */
const FOLD = 0.16
/** Share of the slow changes of brightness that is light, the rest stays as shape. Colour leaves altogether. */
const BRIGHTNESS = 0.85
/** No lamp makes a cloth more than so much brighter (in logs) than it usually is: that is the grey shirt in a black jacket. */
const LAMP = [1.3, 1.9]
/** Keeps the noise of black cloth from counting. */
const FLOOR = 0.006
/** No cloth is whiter than this. */
const WHITEST = 0.9

type Triple = [number, number, number]

/**
 * Moves the slow part of the colours of one garment into its light: changes `own`, `lab` and `lit` of the looks.
 * Returns which of its cloths each cell shows, 0 where that is open, or null for a garment that is hardly seen.
 */
export function settleCloth(looks: Look[], garment: number): (Uint16Array | null)[] | null {
  const mine = looks.map((look) => maskOf(look, garment))
  const calm = looks.map((look, p) => (mine[p] ? averaged(look, mine[p], logs(look, mine[p]), CALM) : null))
  const cells: [part: number, cell: number][] = []
  mine.forEach((mask, p) => mask?.forEach((m, i) => m && cells.push([p, i])))
  if (cells.length < 400) return null
  const kinds = kindsOf(looks, calm, mine, cells)

  // the slow tone of each kind against what is usual for it
  const slow = looks.map(({ roll }) => new Float32Array(roll.columns * roll.rows * 3))
  const sure = looks.map(({ roll }) => new Float32Array(roll.columns * roll.rows))
  for (const kind of new Set(kinds.flatMap((k) => (k ? [...new Set(k)] : [])))) {
    if (!kind) continue
    const masks = kinds.map((k) => (k ? Float32Array.from(k, (v) => (v === kind ? 1 : 0)) : null))
    if (masks.reduce((s, m) => s + (m ? m.reduce((a, b) => a + b, 0) : 0), 0) < 250) continue
    const tones = looks.map((look, p) => (masks[p] ? guided(look, masks[p], calm[p]!, SLOW) : null))
    const usual = [0, 1, 2].map((k) => middle(cells, (p, i) => (kinds[p]![i] === kind ? tones[p]![i * 3 + k] : NaN))) as Triple
    masks.forEach((mask, p) =>
      mask?.forEach((m, i) => {
        if (!m) return
        const off = lightOf(usual, tones[p]![i * 3] - usual[0], tones[p]![i * 3 + 1] - usual[1], tones[p]![i * 3 + 2] - usual[2])
        const same = 1 - smoothstep(LAMP[0], LAMP[1], (off[0] + off[1] + off[2]) / 3)
        for (let k = 0; k < 3; k++) slow[p][i * 3 + k] = same * off[k]
        sure[p][i] = 1
      }),
    )
  }
  looks.forEach((look, p) => {
    if (!mine[p]) return
    const even = spreadOut(look, sure[p], slow[p])
    const { known, label, hint, own, lit, lab } = look
    for (let i = 0; i < known.length; i++) {
      if (label[i] !== garment && (known[i] || hint?.[i] !== garment + 1)) continue
      for (let k = 0; k < 3; k++) {
        const o = i * 3 + k
        const s = even[o]
        const seen = own[o] * lit[o]
        lit[o] = Math.max(0.02, lit[o] * Math.exp(s), seen / WHITEST)
        own[o] = Math.max(0.0015, seen / lit[o])
      }
      lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
    }
  })
  liftShade(looks, garment, kinds, cells, slow)
  return kinds
}

/** Darkness (in logs) that a fold may keep in the own colour. */
const FOLDS = 0.35
/** Depth of shade (in logs) from which on, and at which, its folds are evened out. */
const DEEP = [0.7, 1.6]

/** What is still far darker than the rest of its cloth lies in deep shade, such as a thigh beside the other one. */
function liftShade(looks: Look[], garment: number, kinds: (Uint16Array | null)[], cells: [part: number, cell: number][], slow: Float32Array[]): void {
  const calm = looks.map((look, p) => {
    const mask = kinds[p] && Float32Array.from(look.known, (k, i) => (k && look.label[i] === garment ? 1 : 0))
    return mask ? averaged(look, mask, logs(look, mask), CALM) : null
  })
  // a limb of one single cloth is that cloth up to its outline, where the picture is mixed
  const whole = kinds.map((k) => {
    const all = [...new Set(k)].filter(Boolean)
    return all.length === 1 ? all[0] : 0
  })
  for (const kind of new Set(kinds.flatMap((k) => (k ? [...new Set(k)] : [])))) {
    if (!kind) continue
    const usual = [0, 1, 2].map((k) => middle(cells, (p, i) => (kinds[p]![i] === kind ? calm[p]![i * 3 + k] : NaN))) as Triple
    looks.forEach(({ roll: { part, columns: W }, known, label, mixed, own, lit, lab }, p) => {
      // on the inside of a leg the shade has a sharp border, and stripes run down the outside
      const inner = (i: number) => isLeg(part) && i % W < W / 2 === (part === LEG_L)
      kinds[p]?.forEach((v, i) => {
        if (v !== kind && !(whole[p] === kind && !v && known[i] && label[i] === garment && (mixed[i] || inner(i)))) return
        const off = lightOf(usual, calm[p]![i * 3] - usual[0], calm[p]![i * 3 + 1] - usual[1], calm[p]![i * 3 + 2] - usual[2])
        const dark = Math.max(0, -(off[0] + off[1] + off[2]) / 3 - FOLDS)
        // once deep shade is as bright as the rest, what little light its folds caught would glare
        const deep = 0.85 * smoothstep(DEEP[0], DEEP[1], -(slow[p][i * 3] + slow[p][i * 3 + 1] + slow[p][i * 3 + 2]) / 3)
        if (!(dark > 0 || deep > 0)) return
        // the hue of the shade goes with it
        const share = dark / (dark + FOLDS)
        for (let k = 0; k < 3; k++) {
          const o = i * 3 + k
          const seen = own[o] * lit[o]
          const lift = dark - share * (off[k] + dark + FOLDS)
          own[o] = Math.min(WHITEST, own[o] * Math.exp(lift - deep * (off[k] + lift)))
          lit[o] = seen / own[o]
        }
        lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
      })
    })
  }
}

/** The part of a slow change (in logs) that is light. */
export function lightOf(usual: ArrayLike<number>, r: number, g: number, b: number): Triple {
  let fade = 0
  // blue on its own axis: the less indigo, the paler. Grey-blue cloth is only bluer in the shade, where the sky lights it
  const [dr, dg, db] = [Math.min(0, usual[0]), Math.min(0, usual[1]), Math.min(0, usual[2])]
  const [grey, level] = [(dr + dg + db) / 3, (r + g + b) / 3]
  const [cr, cg, cb] = [dr - grey, dg - grey, db - grey]
  const colour = cr * cr + cg * cg + cb * cb
  if (cb > Math.max(0.18, -0.3 * grey) && cb > cg && cg > cr) fade = Math.min(1.2, Math.max(-0.95, ((r - level) * cr + (g - level) * cg + (b - level) * cb) / colour))
  const rest = [r - fade * dr, g - fade * dg, b - fade * db]
  const mean = (rest[0] + rest[1] + rest[2]) / 3
  return rest.map((v) => v - mean + mean * BRIGHTNESS) as Triple
}

/** Cells of the garment that show nothing but its cloth. */
function maskOf({ known, label, mixed }: Look, garment: number): Float32Array | null {
  let any = 0
  const mask = Float32Array.from(known, (k, i) => {
    const yes = k && label[i] === garment && !mixed[i] ? 1 : 0
    any += yes
    return yes
  })
  return any > 20 ? mask : null
}

const logs = ({ own }: Look, mask: Float32Array) => own.map((v, o) => (mask[(o / 3) | 0] ? Math.log(v + FLOOR) : 0))

/** Mean of `values` over the cells of the mask around each cell, NaN far from all of them. */
function averaged({ roll: { columns: W, rows: H } }: Look, mask: Float32Array, values: Float32Array, radius: number): Float32Array {
  const out = new Float32Array(values.length)
  const amount = blur(mask, W, H, radius)
  for (let k = 0; k < 3; k++) {
    const sum = blur(mask.map((m, i) => (m ? values[i * 3 + k] : 0)), W, H, radius)
    for (let i = 0; i < mask.length; i++) out[i * 3 + k] = amount[i] > 1e-4 ? sum[i] / amount[i] : NaN
  }
  return out
}

/**
 * Like `averaged`, but the border of a shadow stays sharp, or a pale and a dark line would run along both sides of it.
 * Differences in brightness that are small against `FOLD` are evened out, larger ones are followed.
 */
function guided(look: Look, mask: Float32Array, values: Float32Array, radius: number): Float32Array {
  const { columns: W, rows: H } = look.roll
  const amount = blur(mask, W, H, radius)
  const mean = (of: (i: number) => number) => {
    const sum = blur(mask.map((m, i) => (m ? of(i) : 0)), W, H, radius)
    return sum.map((v, i) => (amount[i] > 1e-4 ? v / amount[i] : NaN))
  }
  const level = mask.map((m, i) => (m ? (values[i * 3] + values[i * 3 + 1] + values[i * 3 + 2]) / 3 : 0))
  const middle = mean((i) => level[i])
  const square = mean((i) => level[i] * level[i])
  const out = new Float32Array(values.length)
  for (let k = 0; k < 3; k++) {
    const own = mean((i) => values[i * 3 + k])
    const both = mean((i) => values[i * 3 + k] * level[i])
    const slope = own.map((v, i) => (both[i] - v * middle[i]) / (Math.max(0, square[i] - middle[i] * middle[i]) + FOLD * FOLD))
    const steep = mean((i) => slope[i])
    const base = mean((i) => own[i] - slope[i] * middle[i])
    for (let i = 0; i < mask.length; i++) out[i * 3 + k] = mask[i] ? steep[i] * level[i] + base[i] : own[i]
  }
  return out
}

/** The same map without steps, continued into the cells that have no value. */
function spreadOut({ roll: { columns: W, rows: H } }: Look, sure: Float32Array, values: Float32Array): Float32Array {
  const out = new Float32Array(values.length)
  const reach = [2, 12, 40]
  const amounts = reach.map((radius) => blur(sure, W, H, radius))
  for (let k = 0; k < 3; k++) {
    const own = sure.map((s, i) => (s ? values[i * 3 + k] : 0))
    const sums = reach.map((radius) => blur(own, W, H, radius))
    for (let i = 0; i < sure.length; i++) {
      let left = 1
      reach.forEach((_, n) => {
        if (amounts[n][i] < 1e-4) return
        const share = left * Math.min(1, amounts[n][i] * 2.5)
        out[i * 3 + k] += (share * sums[n][i]) / amounts[n][i]
        left -= share
      })
    }
  }
  return out
}

/** Middle of the values that are numbers. */
function middle(cells: [number, number][], value: (part: number, cell: number) => number): number {
  const list: number[] = []
  for (const [p, i] of cells) {
    const v = value(p, i)
    if (!Number.isNaN(v)) list.push(v)
  }
  return Float64Array.from(list).sort()[list.length >> 1] ?? 0
}

/** Number of the cloth in every cell from 1 on, 0 outside. Colours that run into each other are one cloth in changing light. */
function kindsOf(looks: Look[], calm: (Float32Array | null)[], mine: (Float32Array | null)[], cells: [number, number][]): (Uint16Array | null)[] {
  const features = calm.map((c) => {
    if (!c) return null
    const out = new Float32Array(c.length)
    for (let o = 0; o < c.length; o += 3) {
      if (Number.isNaN(c[o])) continue
      const lab = linearToLab(Math.exp(c[o]), Math.exp(c[o + 1]), Math.exp(c[o + 2]))
      out[o] = lab[0] * 0.6
      out[o + 1] = lab[1]
      out[o + 2] = lab[2]
    }
    return out
  })
  const step = Math.max(1, Math.floor(cells.length / 12000))
  const some = cells.filter((_, n) => n % step === 0)
  const picked = new Float32Array(some.length * 3)
  some.forEach(([p, i], n) => picked.set(features[p]!.subarray(i * 3, i * 3 + 3), n * 3))
  const { centres } = cluster(picked, some.length, KINDS)
  const groups = mine.map((mask, p) => {
    if (!mask) return null
    const f = features[p]!
    return Uint8Array.from(mask, (m, i) => {
      if (!m) return 0
      let best = Infinity
      let own = 0
      for (let g = 0; g < KINDS; g++) {
        const d = (f[i * 3] - centres[g * 3]) ** 2 + (f[i * 3 + 1] - centres[g * 3 + 1]) ** 2 + (f[i * 3 + 2] - centres[g * 3 + 2]) ** 2
        if (d < best) [best, own] = [d, g + 1]
      }
      return own
    })
  })
  const areas = areasOf(looks, groups, features, calm)
  /** Plaid stays plaid in any light. */
  const alike = (a: number, b: number) => Math.abs(areas.rough[a] - areas.rough[b]) < ROUGH
  const N = areas.count + 1
  // how abruptly one area turns into another
  const met = new Map<number, [count: number, jump: number]>()
  areas.ids.forEach((ids, p) => {
    if (!ids) return
    const { columns: W, rows: H } = looks[p].roll
    const f = features[p]!
    for (let r = 0; r < H; r++)
      for (let c = 0; c < W; c++) {
        const i = r * W + c
        if (!ids[i]) continue
        for (const j of [r * W + ((c + STEP) % W), r + STEP < H ? i + STEP * W : i]) {
          const [a, b] = [Math.min(ids[i], ids[j]), Math.max(ids[i], ids[j])]
          if (!a || a === b) continue
          let pair = met.get(a * N + b)
          if (!pair) met.set(a * N + b, (pair = [0, 0]))
          pair[0]++
          pair[1] += Math.hypot(f[i * 3] - f[j * 3], f[i * 3 + 1] - f[j * 3 + 1], f[i * 3 + 2] - f[j * 3 + 2])
        }
      }
  })
  const root = Array.from({ length: N }, (_, g) => g)
  const find = (g: number): number => (root[g] === g ? g : (root[g] = find(root[g])))
  const { mean, tone, size } = areas
  const toneOf = (g: number) => tone.slice(g * 3, g * 3 + 3)
  const apart = (a: number, b: number) => [0, 1, 2].map((c) => mean[a * 3 + c] - mean[b * 3 + c])
  /** The largest area of a group speaks for it: a chain of small steps must not lead from one cloth to another. */
  const join = (a: number, b: number) => {
    const [g, h] = [find(a), find(b)]
    if (g === h) return
    const [big, small] = size[g] >= size[h] ? [g, h] : [h, g]
    root[small] = big
  }
  // the shirt in an open jacket is no part of it that a lamp lights
  const inner = new Set<number>()
  const jumps = (a: number, b: number) => {
    const [n, jump] = met.get(Math.min(a, b) * N + Math.max(a, b)) ?? [0, 0]
    return n > 25 ? jump / n / Math.hypot(...apart(a, b)) : 0
  }
  looks.forEach(({ roll: { part, columns } }, p) => {
    const ids = areas.ids[p]
    if (part !== TRUNK || !ids) return
    const same = (a: number, b: number) => sameDye(toneOf(a), toneOf(b), 1.2, 0.35)
    const stands = (a: number, b: number) => jumps(a, b) > SHARP && isLamp(toneOf(b), toneOf(a)) && !sameDye(toneOf(a), toneOf(b), 2, 0.2)
    const like = (a: number, b: number) => sameDye(toneOf(a), toneOf(b), 0.8, 0.25)
    for (const a of innerAreas({ ids, size, same, stands, like }, columns)) inner.add(a)
  })
  // folds and shade divide the shirt too, and only its largest pieces lie in the middle
  for (const a of inner)
    for (let b = 1; b < N; b++) {
      const [n] = met.get(Math.min(a, b) * N + Math.max(a, b)) ?? [0]
      if (n && size[b] < size[a] && sameDye(toneOf(a), toneOf(b), 0.6, 0.12)) inner.add(b)
    }
  for (const a of inner) for (const b of inner) if (a < b && sameDye(toneOf(a), toneOf(b), 1.1, 0.45)) join(a, b)
  const parted = (a: number, b: number) => inner.has(a) !== inner.has(b)
  for (const [q, [n, jump]] of [...met].sort((a, b) => b[1][0] - a[1][0])) {
    const [a, b] = [Math.floor(q / N), q % N]
    if (parted(a, b)) continue
    const far = Math.hypot(...apart(a, b))
    if (n <= 25 || !alike(a, b) || (far > CLOSE && jump / n > SHARP * far)) continue
    const [g, h] = [toneOf(find(a)), toneOf(find(b))]
    if (sameDye(g, h, 0.95, 0.4) || isGlow(g, h) || isGlow(h, g)) join(a, b)
  }
  // a lamp at the side and a shadow have sharp borders too: the same dye in other light, over a wide area
  const touching = new Set<number>()
  for (const [q, [n, jump]] of met) {
    const [a, b] = [Math.floor(q / N), q % N]
    const [dim, lit] = tone[a * 3] + tone[a * 3 + 1] + tone[a * 3 + 2] < tone[b * 3] + tone[b * 3 + 1] + tone[b * 3 + 2] ? [a, b] : [b, a]
    if (n < 25 || !alike(a, b) || parted(a, b)) {
      if (n >= 25) touching.add(q)
      continue
    }
    const [low, high] = [dim, lit].map(toneOf)
    const wide = Math.min(thick(size[a], areas.rim[a]), thick(size[b], areas.rim[b])) > WIDE
    const shade = areas.side[dim] > 12 && thick(size[dim], areas.rim[dim]) > NARROW && size[lit] > 2 * size[dim]
    if (((wide || shade) && sameDye(low, high, 0.8, 0.2)) || (areas.side[lit] > 12 && thick(size[lit], areas.rim[lit]) > NARROW && size[dim] > 0.5 * size[lit] && isLamp(low, high)) || (jump / n < 0.88 * Math.hypot(...apart(a, b)) && areas.side[dim] > 12 && size[lit] > size[dim] && isGlow(low, high))) join(dim, lit)
    else {
      // the lamp left only a corner in the shade: the cloth of that corner lies elsewhere too
      const far = areas.side[lit] > 12 && thick(size[lit], areas.rim[lit]) > NARROW && size[dim] > 2 * AREA && n > size[dim] && isLamp(low, high)
      const more = far ? size.reduce((best, s, g) => (g && s > size[lit] && s > size[best] && alike(g, dim) && !parted(g, dim) && sameDye(toneOf(g), low, 0.95) ? g : best), 0) : 0
      if (more) {
        join(more, dim)
        join(more, lit)
      } else touching.add(q)
    }
  }
  // cloth on both sides of an arm is the same when only its brightness differs
  const total = new Float64Array(N * 2)
  const sumUp = () => {
    total.fill(0)
    for (let g = 1; g < N; g++) {
      const h = find(g)
      total[h * 2] += size[g]
      total[h * 2 + 1] += areas.rim[g]
    }
  }
  sumUp()
  const heads = [...new Set(root.map((_, g) => find(g)))].filter((g) => g && total[g * 2] > 0).sort((a, b) => total[b * 2] - total[a * 2])
  const apartFrom = new Set<number>()
  for (const q of touching) for (const [a, b] of [[find(Math.floor(q / N)), find(q % N)]]) apartFrom.add(a * N + b).add(b * N + a)
  heads.forEach((g, n) => {
    for (const h of heads.slice(0, n)) {
      // the lit corner of a jacket may lie on another limb, where nothing else of it shows
      if (parted(g, h)) continue
      const corner = areas.side[g] > 8 && total[g * 2] < 0.15 * total[h * 2] && isLamp(toneOf(h), toneOf(g))
      // bright light washes the weave out
      const close = alike(g, h) || (corner && areas.rough[g] < areas.rough[h])
      // the shade side of a jacket gets its light from the sky or from a wall
      if (n && h === heads[0] && find(h) === h && areas.side[g] > 8 && alike(g, h) && total[g * 2] < 0.4 * total[h * 2] && isShade(toneOf(g), toneOf(h))) {
        root[g] = h
        break
      }
      if (find(h) !== h || !close || apartFrom.has(g * N + h) || !(corner || sameDye(toneOf(g), toneOf(h), 0.95))) continue
      root[g] = h
      break
    }
  })
  // what lies beside and below the shirt is all the one jacket, however differently its sides are lit
  if (inner.size) {
    const [jacket, ...others] = heads.filter((g) => find(g) === g && !inner.has(g) && size[g] >= AREA)
    for (const g of others) {
      const [low, high] = [toneOf(g), toneOf(jacket)]
      if (sameDye(low, high, 1.5, 0.45) || isShade(low, high) || isShade(high, low) || isLamp(low, high) || isLamp(high, low)) root[g] = jacket
    }
  }
  // a lamp may bleach one side of an open jacket until it looks like the shirt, but both sides are of one cloth
  looks.forEach(({ roll: { part, columns: W } }, p) => {
    const ids = areas.ids[p]
    if (part !== TRUNK || !ids) return
    const facing = new Map<number, Map<number, number>>()
    ids.forEach((a, i) => {
      if (!a || size[a] < AREA || inner.has(a)) return
      const c = i % W
      const h = ids[i - c + W - 1 - c]
      // the middle of the chest is the shirt
      if (Math.abs(c - W / 2) < 0.08 * W) return
      const list = facing.get(a) ?? facing.set(a, new Map()).get(a)!
      list.set(h && find(h), (list.get(h && find(h)) ?? 0) + 1)
    })
    for (const [a, list] of facing) {
      const [h, n] = [...list].filter(([g]) => g).sort((x, y) => y[1] - x[1])[0] ?? [0, 0]
      const [low, high, now] = [toneOf(h), toneOf(a), toneOf(find(a))]
      const seen = size[a] - (list.get(0) ?? 0)
      const far = (tone: ArrayLike<number>) => Math.hypot(...high.map((v, k) => v - tone[k]))
      if (!(h && h !== find(a) && !inner.has(h) && n > MIRRORED * seen && seen > 0.15 * size[a] && size[h] > size[a] && (low.every((v, k) => high[k] > v + 0.1) || far(low) < far(now)))) continue
      // the shirt that was thought to be the same goes on without it
      const others = root.map((_, g) => g).filter((g) => g !== a && find(g) === a)
      const heir = others.reduce((best, g) => (size[g] > size[best] ? g : best), others[0] ?? a)
      for (const g of others) root[g] = heir
      root[a] = find(h)
    }
  })
  sumUp()
  // where two cloths run into each other without a step they are one: evened out apart from each other, they would get one
  for (const [a, b] of softly(met, N, find, mean, size)) if (!parted(a, b) && sameDye(toneOf(a), toneOf(b), 1.5, 0.45)) join(a, b)
  sumUp()
  // folds and the soft borders of shadows are narrow, and still the same cloth
  for (const g of heads.slice().reverse()) {
    if (find(g) !== g || thick(total[g * 2], total[g * 2 + 1]) >= NARROW) continue
    const near = heads.find((h) => h !== g && find(h) === h && !parted(g, h) && thick(total[h * 2], total[h * 2 + 1]) >= NARROW && sameDye(toneOf(g), toneOf(h), 0.95))
    if (near) root[g] = near
  }
  sumUp()
  // narrow strips lie on the soft border between two colours, or are stripes: they take the light of what is around them
  const narrow = heads.filter((g) => find(g) === g && thick(total[g * 2], total[g * 2 + 1]) < NARROW)
  const all = heads.reduce((s, g) => s + (find(g) === g ? total[g * 2] : 0), 0)
  // when stripes are all there is, their mean tells the light
  const striped = narrow.reduce((s, g) => s + total[g * 2], 0) > 0.6 * all
  // where nearly everything is one cloth, what is darker or brighter in the same hue is that cloth in other light
  const [main] = heads.filter((g) => find(g) === g)
  if (!striped && main && total[main * 2] > PLAIN * all) for (let g = 1; g < N; g++) if (find(g) !== main && size[g] && !parted(g, main) && sameDye(toneOf(g), toneOf(main), 1, 0.3)) root[g] = main
  // denim is worn pale in places and lit by the sky in others, which `lightOf` tells apart only within one cloth
  if (!striped && main && indigo(toneOf(main))) for (let g = 1; g < N; g++) if (find(g) !== main && size[g] && !parted(g, main) && indigo(toneOf(g)) && sameDye(toneOf(g), toneOf(main), 1.3, 0.55)) root[g] = main
  // folds of pale satin mirror skin and each other, and are red without a sharp border, which a print has
  if (!striped && main)
    for (let g = 1; g < N; g++) {
      if (find(g) === main || !size[g] || size[g] > 0.15 * total[main * 2] || parted(g, main)) continue
      let [soft, all, step] = [0, 0, 0]
      for (const [q, [n, jump]] of met) {
        const [a, b] = [Math.floor(q / N), q % N]
        if ((a !== g && b !== g) || find(a === g ? b : a) !== main) continue
        soft += jump / Math.max(1, Math.hypot(...apart(a, b)))
        all += n
        // a deep fold is reached in steps, and only the last one counts
        if (n > 25) step = Math.max(step, Math.min(DEEPER, parts(toneOf(main)).mean - parts(toneOf(a === g ? b : a)).mean))
      }
      if (all > 25 && soft < GENTLE * all && isGlow(toneOf(g).map((v) => v + step), toneOf(main))) root[g] = main
    }
  // shade on a leg can be so deep that nothing is left of the dye, but unlike a black panel it comes on in steps
  if (!striped && main) {
    const leg = onLegs(looks, areas.ids, N)
    const bright = (g: number) => (tone[g * 3] + tone[g * 3 + 1] + tone[g * 3 + 2]) / 3
    const wide = (g: number) => leg[g] > 0.9 && thick(size[g], areas.rim[g]) > STRIP && !parted(g, main)
    const reached = root.map((_, g) => g).filter((g) => g && find(g) === main && wide(g))
    const borders = [...met].filter(([, [n]]) => n > 25).map(([q]) => [Math.floor(q / N), q % N])
    const seen = new Set(reached)
    for (const a of reached)
      for (const pair of borders) {
        const b = pair[0] === a ? pair[1] : pair[1] === a ? pair[0] : 0
        if (!b || seen.has(b) || !wide(b) || bright(b) > bright(a) || bright(b) < bright(a) - STAIR || size[b] > total[main * 2]) continue
        seen.add(b)
        reached.push(b)
      }
    if (reached.some((g) => bright(g) < BLACK && find(g) !== main)) for (const g of reached) root[g] = main
  }
  const out = Uint16Array.from(root, (_, g) => (striped && g ? 1 : g && find(g) === main ? main : narrow.includes(find(g)) ? 0 : find(g)))
  return areas.ids.map((ids) => ids && ids.map((g) => out[g]))
}

/** Fewest cells at the border of two cloths that tell how it looks, and the share of their usual difference that it has at least. */
const BORDER = 60
const STEPS = 0.5

/** Pairs of cloths whose colours differ much less at their common border than on the whole. */
export function softly(met: ReadonlyMap<number, readonly [count: number, jump: number]>, N: number, find: (g: number) => number, mean: ArrayLike<number>, size: ArrayLike<number>): [number, number][] {
  const sums = new Map<number, number[]>()
  for (let g = 1; g < N; g++) {
    const own = sums.get(find(g)) ?? [0, 0, 0, 0]
    for (let k = 0; k < 3; k++) own[k] += mean[g * 3 + k] * size[g]
    own[3] += size[g]
    sums.set(find(g), own)
  }
  const borders = new Map<number, [number, number]>()
  for (const [q, [n, jump]] of met) {
    const [a, b] = [find(Math.floor(q / N)), find(q % N)]
    if (a === b) continue
    const key = Math.min(a, b) * N + Math.max(a, b)
    const [m, j] = borders.get(key) ?? [0, 0]
    borders.set(key, [m + n, j + jump])
  }
  return [...borders].flatMap(([q, [n, jump]]): [number, number][] => {
    const [a, b] = [Math.floor(q / N), q % N]
    const [p, r] = [sums.get(a)!, sums.get(b)!]
    const far = Math.hypot(...[0, 1, 2].map((k) => p[k] / p[3] - r[k] / r[3]))
    return n >= BORDER && jump / n < STEPS * far ? [[a, b]] : []
  })
}

/** Brightness (in logs) below which cloth counts as black, the most by which one step into the shade is darker, and the width in cells of an area that is no blurred border. */
const BLACK = -3.2
const STAIR = 0.75
const STRIP = 5
/** Share of the difference between two places that their common border shows at most when the one is a fold of the other. */
const GENTLE = 0.85
/** The most by which (in logs) such folds may lie in the shade of others. */
const DEEPER = 0.6

/** Share of every area that lies on the legs. */
function onLegs(looks: Look[], ids: (Uint16Array | null)[], N: number): Float64Array {
  const [legs, all] = [new Float64Array(N), new Float64Array(N)]
  ids.forEach((list, p) =>
    list?.forEach((g) => {
      all[g]++
      if (isLeg(looks[p].roll.part)) legs[g]++
    }),
  )
  return legs.map((v, g) => v / Math.max(1, all[g]))
}

/** Share of the visible other side of the trunk that has to be another cloth. */
const MIRRORED = 0.6
/** Share of a garment from which on the rest of it is judged by its largest cloth. */
const PLAIN = 0.55
/** Width in cells of an area that is no stripe, and of one that is wide enough to be the shadow of an arm. */
const NARROW = 9
const WIDE = 22
const thick = (size: number, rim: number) => (2 * size) / Math.max(1, rim)

/** Whether a colour in logs is that of blue denim. */
function indigo(c: number[]): boolean {
  const [light, a, b] = linearToLab(Math.exp(c[0]), Math.exp(c[1]), Math.exp(c[2]))
  return light > 12 && light < 80 && b < -5 && b < 1.3 * a
}

/** Parts of a colour in logs: mean and what is left. */
const parts = (c: number[]) => {
  const mean = (c[0] + c[1] + c[2]) / 3
  return { mean, rest: c.map((v) => v - mean) }
}

/** Whether two colours in logs differ by hardly more than their brightness. */
export function sameDye(a: number[], b: number[], most: number, tint = 0.24): boolean {
  const [p, q] = [parts(a), parts(b)]
  return Math.abs(p.mean - q.mean) < most && Math.hypot(...p.rest.map((v, k) => v - q.rest[k])) < tint
}

/** Whether the second colour in logs may be the first one in the light of a lamp: brighter and paler, but not another dye. White panels sit on dark cloth and are far brighter still. */
export function isLamp(low: number[], high: number[]): boolean {
  const [dim, lit] = [parts(low), parts(high)]
  const [weak, strong] = [Math.hypot(...dim.rest), Math.hypot(...lit.rest)]
  const along = dim.rest.reduce((s, v, k) => s + v * lit.rest[k], 0)
  return dim.mean > -3 && lit.mean > dim.mean + 0.3 && lit.mean < dim.mean + 2.1 && (strong < 0.3 || (along > 0.7 * weak * strong && strong < 1.3 * weak))
}

/** Whether the first colour in logs may be the second one in the shade: darker, and bluer because only the sky lights it. */
export function isShade(low: number[], high: number[]): boolean {
  const [dim, lit] = [parts(low), parts(high)]
  const turn = dim.rest.map((v, k) => v - lit.rest[k])
  return dim.mean < lit.mean - 0.2 && dim.mean > lit.mean - 1.3 && turn[2] > 0 && turn[0] < 0 && Math.hypot(...turn) < 0.6
}

/** Whether the first colour in logs may be the second one, a white, in the glow of skin beside it. */
export function isGlow(low: number[], high: number[]): boolean {
  const [dim, lit] = [parts(low), parts(high)]
  return lit.mean > -1 && Math.hypot(...lit.rest) < 0.35 && dim.mean > lit.mean - 1 && dim.rest[0] > dim.rest[1] && dim.rest[1] > dim.rest[2] && dim.rest[0] - dim.rest[2] < 1.6
}

/** Smallest area in cells that is judged by itself. */
const AREA = 30

/** Connected areas of one colour, numbered from 1 on over all rolls, with their mean colours. Specks count as 0. */
function areasOf(looks: Look[], groups: (Uint8Array | null)[], features: (Float32Array | null)[], calm: (Float32Array | null)[]): { ids: (Uint16Array | null)[]; count: number; mean: number[]; tone: number[]; size: number[]; rim: number[]; side: number[]; rough: number[] } {
  let count = 0
  const mean = [0, 0, 0]
  const tone = [0, 0, 0]
  const rim = [0]
  const size = [0]
  const rough = [0]
  /** Cells beside the part of the limb that the photo does not show. */
  const side = [0]
  const ids = groups.map((group, p) => {
    if (!group) return null
    const { known, roll, own } = looks[p]
    const { columns: W, rows: H } = roll
    const f = features[p]!
    const out = new Uint16Array(group.length)
    const seen = new Uint8Array(group.length)
    for (let start = 0; start < group.length; start++) {
      if (!group[start] || seen[start]) continue
      const area = [start]
      seen[start] = 1
      const sum = [0, 0, 0]
      const logs = [0, 0, 0]
      let open = 0
      let edge = 0
      let vary = 0
      for (let q = 0; q < area.length; q++) {
        const i = area[q]
        const c = i % W
        if (!known[i - c + ((c + 6) % W)] || !known[i - c + ((c + W - 6) % W)]) open++
        vary += Math.abs(Math.log(own[i * 3 + 1] + FLOOR * 2) - calm[p]![i * 3 + 1])
        for (let k = 0; k < 3; k++) {
          sum[k] += f[i * 3 + k]
          logs[k] += calm[p]![i * 3 + k]
        }
        let inside = true
        for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
          if (j < 0 || j >= W * H || group[j] !== group[start]) {
            inside = false
            continue
          }
          if (seen[j]) continue
          seen[j] = 1
          area.push(j)
        }
        if (!inside) edge++
      }
      if (area.length < AREA || count > 60000) continue
      count++
      size.push(area.length)
      side.push(open / 6)
      rim.push(edge)
      rough.push(vary / area.length)
      tone.push(...logs.map((v) => v / area.length))
      mean.push(...sum.map((v) => v / area.length))
      for (const i of area) out[i] = count
    }
    return out
  })
  return { ids, count, mean, tone, size, rim, side, rough }
}
