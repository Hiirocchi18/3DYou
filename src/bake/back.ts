/**
 * What the hidden side of the clothes looks like from afar: which garment lies where, and in which tone. Both
 * run level around the body from one edge of the visible part to the other, so that hems, belts, stripes and
 * colour blocks close at the back.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { evenLabels } from './borders'
import { isLamp, sameDye } from './dye'
import { threadsOf } from './fray'
import { blur, type Look } from './look'
import { isArm, isLeg, TRUNK } from '@/fit/shell'
import { goesDown } from './goesDown'
import { collarLine } from './neck'
import { aroundNeck, withoutScarf } from './scarf'
import { CELL } from './unroll'

export interface Back {
  /** Garment per cell, -1 for skin, on the visible and on the hidden side. */
  label: Int8Array
  /** Calm colour of the cloth around each cell (linear RGB), 0 where there is none. */
  tone: Float32Array
  /** 1 where the tone is that of a stripe and has to be met, however far it is from the copied cloth. */
  painted?: Uint8Array
  /** Edge of a garment where it was drawn and not seen: how far inside each cell lies (a half on the edge), and how much that counts. */
  edge?: { garment: number; inside: Float32Array; sure: Float32Array }
  /** 1 where the shirt lies in an open jacket, behind a hand as well. */
  shirt?: Uint8Array
  /** The top has the collar of a shirt, which goes around behind the neck. */
  folded?: boolean
}

/** Cells over which tones are averaged: far around the body, little along it. */
const AROUND = 9
const ALONG = 4

interface End {
  label: number
  near: number[]
  wide: number[]
  /** What sets the edge apart from the rest is light or wear, which ends slowly. */
  soft?: boolean
}

/** Metres beyond the last row that shows a garment, over which its colour there gives way to the usual one. */
const ENDS = [0.02, 0.14]

export const emptyBack = (): Back => ({ label: new Int8Array(1).fill(-2), tone: new Float32Array(3) })

/** Cells around the edge of a scarf or a shirt in which its pure colour is looked for, and the steps of that search: right at the edge it is mixed already. */
const PURE = 32
const STEP = 4
/** Difference (Lab) of a place that may be such a mixed edge. */
const EDGE = 3
/** Least difference of that other cloth, a dark red jumper in a black coat. */
const PIECE = 17

/** For every known cell how much its tone differs from the usual one of its garment if it is another cloth, a scarf on a coat, else 0. */
export function foreignOf({ known, label, tone }: { known: Uint8Array; label: Int8Array; tone: Float32Array }, usual: number[][]): Float32Array {
  const out = new Float32Array(known.length)
  for (let i = 0; i < known.length; i++) {
    const own = known[i] && label[i] >= 0 ? usual[label[i]] : null
    if (!own) continue
    const colour = [tone[i * 3], tone[i * 3 + 1], tone[i * 3 + 2]]
    const off = apart(colour, own)
    if (off > PIECE && !sameCloth(colour, own)) out[i] = off
  }
  return out
}

/** The cell of such another cloth that a known cell belongs to or borders on, or -1 where all around it is the usual one. */
export function pieceNear(i: number, label: Int8Array, foreign: Float32Array, W: number): number {
  let [best, most] = [-1, 0]
  for (let y = -PURE; y <= PURE; y += STEP)
    for (let x = -PURE; x <= PURE; x += STEP) {
      const j = i + y * W + x
      if (j >= 0 && j < foreign.length && foreign[j] > most && label[j] === label[i]) [best, most] = [j, foreign[j]]
    }
  return best
}

/** From the row of a skirt on there is nothing else. */
export function backOf(look: Look, usual: number[][], skirt: { row: number; garment: number } | null = null, sleeved = -1): Back {
  const { roll, known, label: seen, own } = look
  const { columns: W, rows: H, triangle, arc, girth } = roll
  const cells = W * H
  const label = new Int8Array(cells).fill(-2)
  const tone = new Float32Array(cells * 3)
  const wide = new Float32Array(cells * 3)
  const labels = [...new Set(seen.filter((_, i) => known[i] > 0))]
  for (const g of labels) {
    const mine = Uint8Array.from(seen, (l, i) => (l === g && known[i] ? 1 : 0))
    // a badge or a torn thread says nothing about the cloth beside it
    const torn = g >= 0 ? threadsOf(look, g) : null
    const mask = Float32Array.from(mine, (m, i) => (m && !look.marks?.[i] && !torn?.[i] ? 1 : 0))
    for (const [into, around, along] of [[tone, AROUND, ALONG], [wide, 26, 6]] as const) {
      const amount = blur(mask, W, H, around, along)
      for (let k = 0; k < 3; k++) {
        const sum = blur(
          mask.map((m, i) => m * own[i * 3 + k]),
          W,
          H,
          around,
          along,
        )
        // a lonely cell drowns in the rounding of the sums
        for (let i = 0; i < cells; i++) if (mine[i]) into[i * 3 + k] = amount[i] > 1e-4 ? sum[i] / amount[i] : own[i * 3 + k]
      }
    }
  }
  for (let i = 0; i < cells; i++) if (known[i]) label[i] = seen[i]

  bridge(look, label, tone, wide, usual)

  // the widest hidden stretch of every row and what lies at its two ends
  const gaps = Array.from({ length: H }, (_, r) => widest(known, r * W, W))
  const foreign = foreignOf({ known, label: seen, tone }, usual)
  const endOf = (i: number): End => {
    const [near, far] = [tone, wide].map((t) => Array.from(t.subarray(i * 3, i * 3 + 3)))
    const own = usual[seen[i]]
    // the mixed edge of a scarf would run around the back as a grey band
    const off = own ? apart(near, own) : 0
    const edge = off > EDGE && off < OTHER && pieceNear(i, seen, foreign, W) >= 0
    return own && (edge || (look.mixed[i] && off > 14)) ? { label: seen[i], near: own, wide: own } : { label: seen[i], near, wide: far }
  }
  const ends = [0, 1].map((e) =>
    gaps.map((g, r) => {
      if (!g) return null
      return endOf(r * W + ((g.start + (e === 0 ? -1 : g.count) + W) % W))
    }),
  )
  const profiles = ends.map((side) => calmLabels(side.map((e) => (e ? e.label : null))))
  const limb = isArm(roll.part) || isLeg(roll.part)
  const plan = matched(profiles.map((p) => sections(p, limb)), H)
  const toneAt = (e: number, r: number, g: number): End | null => {
    // a slanted hem: take the tone of this garment from the nearest row that shows it
    let first: End | null = null
    let until = H
    for (let d = 0; d < until; d++)
      for (const q of [r - d, r + d]) {
        const end = ends[e][q]
        if (end?.label !== g) continue
        // above a crossed arm only the shirt of an open jacket may be left: a few rows on is the jacket
        if (!d || !usual[g] || apart(end.near, usual[g]) < OTHER) return end
        if (!first) until = Math.min(H, d + 40)
        first ??= end
      }
    return first
  }
  const around = (r: number) => {
    for (let d = 1; d < H; d++) for (const q of [r - d, r + d]) if (gaps[q] && gaps[q].count < 0.8 * W) return gaps[q]
    return null
  }
  /** Share of the front at this height that has about this colour. */
  const share = (r: number, g: number, colour: number[], reach = 8) => {
    let hits = 0
    let rows = 0
    for (let q = Math.max(0, r - reach); q <= Math.min(H - 1, r + reach); q += Math.max(1, reach >> 1), rows++)
      for (let c = 0; c < W; c += 4) {
        const i = q * W + c
        if (known[i] && seen[i] === g && apart(wide.subarray(i * 3, i * 3 + 3), colour) < 12) hits++
      }
    return (hits * 8) / (rows * W)
  }
  withoutMarks(ends, (end, r) => share(r, end.label, end.near, 1) > 0.55 * (known.subarray(r * W, r * W + W).reduce((n, k) => n + (k ? 1 : 0), 0) / (W / 2)))
  if (roll.part === TRUNK) {
    const middle = gaps.map((_, r) => (known[r * W + (W >> 1)] ? endOf(r * W + (W >> 1)) : null))
    for (const side of ends) withoutShirt(side, middle)
    withoutScarf(ends, usual, apart)
  }
  // rows to the nearest one that shows a garment
  const away = new Map<number, Float32Array>()
  const offOf = (g: number): Float32Array => {
    let off = away.get(g)
    if (!off) {
      off = Float32Array.from({ length: H }, (_, r) => (ends.some((side) => side[r]?.label === g) ? 0 : Infinity))
      for (let r = 1; r < H; r++) off[r] = Math.min(off[r], off[r - 1] + 1)
      for (let r = H - 2; r >= 0; r--) off[r] = Math.min(off[r], off[r + 1] + 1)
      away.set(g, off)
    }
    return off
  }
  const cache = new Map<number, [End | null, End | null]>()
  const pair = (r: number, g: number) => {
    const key = r * 64 + g + 2
    let p = cache.get(key)
    if (!p) {
      p = [toneAt(0, r, g), toneAt(1, r, g)]
      if (g >= 0) p = agreed(p[0], p[1], usual[g], roll.part === TRUNK ? smoothstep(0.15, 0.06, r * CELL) : 0, (c) => Math.max(share(r, g, c), share(r, g, c, 1)))
      // cloth that a lamp bleached at the edge of the visible part stays there
      p = p.map((e) => (e && (e.soft || !gaps[r]) && e.near[1] > e.wide[1] && apart(e.near, e.wide) > GLARE ? { ...e, near: e.wide } : e)) as typeof p
      // far from everything that the photo shows of a garment it has its usual colour, and not that of the last lit spot
      const usually = usual[g] ? smoothstep(ENDS[0], ENDS[1], offOf(g)[r] * CELL) : 0
      const calmer = (c: number[]) => c.map((v, k) => v + (usual[g][k] - v) * usually)
      if (usually > 0) p = p.map((e) => e && { ...e, near: calmer(e.near), wide: calmer(e.wide) }) as typeof p
      cache.set(key, p)
    }
    return p
  }
  for (let r = 0; r < H; r++) {
    // where arms hide a whole row, the hidden side still begins where it does above
    const gap = gaps[r] ?? around(r) ?? { start: 0, count: W }
    const row = r * W
    const from = row + ((gap.start + W - 1) % W)
    const total = gap.count >= W ? girth[r] : distance(arc, girth[r], from, row + ((gap.start + gap.count) % W))
    for (let k = 0; k < gap.count; k++) {
      const i = row + ((gap.start + k) % W)
      if (triangle[i] < 0 || label[i] > -2) continue
      const way = gap.count >= W ? (arc[i] / Math.max(1e-6, girth[r])) * total : distance(arc, girth[r], from, i)
      const t = total > 0 ? way / total : 0.5
      const g = skirt && r >= skirt.row ? skirt.garment : sectionAt(plan, r, t)
      label[i] = g
      const [a, b] = pair(r, g)
      if (!a && !b) continue
      const mix = a && b ? smoothstep(0.15, 0.85, t) : a ? 0 : 1
      const da = a ? Math.exp(-way / fade(a)) : 0
      const db = b ? Math.exp(-(total - way) / fade(b)) : 0
      for (let c = 0; c < 3; c++) {
        const base = (a ? a.wide[c] * (1 - mix) : 0) + (b ? b.wide[c] * mix : 0)
        tone[i * 3 + c] = Math.max(0.001, base + (a ? (a.near[c] - a.wide[c]) * da : 0) + (b ? (b.near[c] - b.wide[c]) * db : 0))
      }
    }
  }
  const folded = roll.part === TRUNK && neckline(look, label, sleeved >= 0 ? { garment: sleeved, colour: usual[sleeved], tone } : null)
  holes(look, label, tone)
  const before = label.slice()
  evenLabels(look, label)
  retone(look, before, label, tone)
  settle(look, label, tone, usual)
  if (roll.part === TRUNK && !skirt) goesDown(look, label, tone)
  const { paint } = look
  const scarf = aroundNeck(look, label, tone, usual)
  if (!paint) return scarf ? { label, tone, painted: scarf } : { label, tone, folded }
  const painted = scarf ?? new Uint8Array(cells)
  for (let i = 0; i < cells; i++) {
    const s = paint[i * 4 + 3]
    if (!s || label[i] !== look.painted || known[i]) continue
    for (let k = 0; k < 3; k++) tone[i * 3 + k] += (paint[i * 4 + k] - tone[i * 3 + k]) * s
    painted[i] = 1
  }
  return { label, tone, painted, folded: folded && !scarf }
}

/** Cells between a bare arm and the edge of a sleeveless top. */
const ARMHOLE = 12

/**
 * Whether each arm is bare from the shoulder on. The strap of a top may reach a little onto the arm at the armhole, so
 * where the columns are known, only those count that begin at the top of the shoulder.
 */
export function bareArms(arms: Pick<Back, 'label'>[], columns: number[] = []): boolean[] {
  return arms.map(({ label: l }, n) => {
    const W = columns[n] ?? l.length
    const until = Math.floor(l.length / 5)
    const outer = (i: number) => {
      for (let r = 0; r < (SHOULDER * l.length) / W; r++) if (l[r * W + (i % W)] > -2) return true
      return false
    }
    const top = l.subarray(0, until).filter((v, i) => v > -2 && (W === l.length || outer(i)))
    return top.length > 50 && top.filter((v) => v < 0).length > 0.8 * top.length
  })
}

/** Share of an arm within which its columns begin on the outer side of the shoulder. */
const SHOULDER = 0.04
/** Share of an arm that the edge of a top without sleeves can reach. */
const ONTO = 0.25

/**
 * An arm in front of the chest catches a little of the top beside it, which would become a cuff on the bare arm. Only the
 * edge that comes over the armhole from the trunk stays, as far as the photo shows it.
 */
export function withoutCuffs({ roll: { columns: W, rows: H, triangle }, known, firm }: Pick<Look, 'roll' | 'known' | 'firm'>, { label }: Pick<Back, 'label'>, garments: Set<number>): void {
  const stays = new Uint8Array(label.length)
  const queue: number[] = []
  const add = (i: number) => {
    if (stays[i] || !known[i] || !garments.has(label[i])) return
    stays[i] = 1
    queue.push(i)
  }
  // the armhole is where columns begin late
  for (let c = 0; c < W; c++) {
    let r = 0
    while (r < H * ONTO && triangle[r * W + c] < 0) r++
    if (r > H * SHOULDER && r < H * ONTO) add(r * W + c)
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]
    const c = i % W
    for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) if (j >= 0 && j < W * H * ONTO) add(j)
  }
  for (let i = 0; i < label.length; i++) {
    if (!garments.has(label[i]) || stays[i]) continue
    label[i] = -1
    known[i] = firm[i] = 0
  }
}

/** Sleeveless clothes end a little before the armhole, unless the photo shows them there, if only at a grazing angle. */
export function openArms({ roll: { columns: W, rows: H, triangle }, known, hint }: Pick<Look, 'roll' | 'known' | 'hint'>, { label }: Pick<Back, 'label'>, bare: boolean[]): void {
  if (!bare[0] && !bare[1]) return
  const hole = new Float32Array(W * H)
  for (let c = 0; c < W; c++) {
    // the left arm of the person is on the right half
    if (!bare[c >= W / 2 ? 0 : 1]) continue
    let begun = false
    for (let r = 0; r < H * 0.7; r++) {
      if (triangle[r * W + c] >= 0) begun = true
      else if (begun) hole[r * W + c] = 1
    }
  }
  const near = blur(hole, W, H, ARMHOLE >> 1)
  for (let i = 0; i < label.length; i++) if (near[i] > 0.02 && label[i] >= 0 && !known[i] && hint?.[i] !== label[i] + 1) label[i] = -1
}

/** Largest patch of skin that a garment may enclose, in cells, and how far its colour (Lab) may be from the cloth around it to count as cloth. */
const PEEP = 4000
const SHEER = 14
/** Where the edge of such a patch is uncertain, the cloth around it is looked for this many cells further out. */
const RIM = 9

const usualOf = (cells: number[], own: Float32Array) => (cells.length < 8 ? null : [0, 1, 2].map((k) => cells.map((i) => own[i * 3 + k]).sort((a, b) => a - b)[cells.length >> 1]))

/**
 * A forearm in front of the belly leaves its skin on the cloth when the measured arm lies a little beside the one
 * in the photo. Skin in the midst of one garment is such a trace, and the cloth goes on there. What looks like the cloth around it, as
 * a sheer blouse over the skin does, stays as the photo shows it. With `unseen` only places count that the photo hardly shows,
 * because trousers can be torn.
 */
export function withoutPeeps({ roll: { columns: W, rows: H, triangle }, known, firm, own }: Pick<Look, 'roll' | 'known' | 'firm' | 'own'>, { label, tone }: Pick<Back, 'label' | 'tone'>, usual: number[][], unseen = false): void {
  const seen = new Uint8Array(W * H)
  for (let s = 0; s < W * H; s++) {
    if (seen[s] || triangle[s] < 0 || label[s] !== -1) continue
    seen[s] = 1
    const group = [s]
    let around = -2
    let open = false
    const border: number[] = []
    for (let k = 0; k < group.length; k++) {
      const i = group[k]
      const c = i % W
      if (i < W || i >= W * (H - 1)) open = true
      for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || seen[j]) continue
        if (triangle[j] < 0) open = true
        else if (label[j] === -1) {
          seen[j] = 1
          group.push(j)
        } else if (around === -2 || around === label[j]) {
          around = label[j]
          if (known[j]) border.push(j)
        } else open = true
      }
    }
    if (open || around < 0 || group.length > PEEP) continue
    if (unseen && group.filter((i) => known[i]).length > 0.1 * group.length) continue
    if (border.length < 8) border.push(...beyond(group, around, { W, H, label, known }))
    // the shirt in an open jacket has a colour of its own
    const cloth = usualOf(border, own) ?? usual[around]
    const inside = usualOf(group.filter((i) => known[i]), own)
    const same = inside && border.length > 0 && apart(inside, cloth) < SHEER
    for (const i of group) {
      label[i] = around
      if (!same || !known[i]) known[i] = firm[i] = 0
      tone.set(cloth, i * 3)
    }
  }
}

/**
 * A blouse can be so sheer that the networks take a part of it for skin. What a garment encloses and what has the colour of the
 * cloth around it belongs to it, as the photo shows it. Changes the look.
 */
export function sheer({ roll: { columns: W, rows: H, triangle }, known, firm, label, own }: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'own'>): void {
  const met = new Uint8Array(W * H)
  for (let s = 0; s < W * H; s++) {
    if (met[s] || triangle[s] < 0 || label[s] !== -1) continue
    met[s] = 1
    const group = [s]
    let around = -2
    let open = false
    for (let k = 0; k < group.length; k++) {
      const i = group[k]
      const c = i % W
      if (i < W || i >= W * (H - 1)) open = true
      for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || met[j]) continue
        if (triangle[j] < 0 || label[j] < -1 || (label[j] >= 0 && around >= 0 && around !== label[j])) open = true
        else if (label[j] >= 0) around = label[j]
        else {
          met[j] = 1
          group.push(j)
        }
      }
    }
    if (open || around < 0 || group.length > PEEP) continue
    const shown = group.filter((i) => own[i * 3] + own[i * 3 + 1] + own[i * 3 + 2] > 0)
    const [inside, cloth] = [usualOf(shown, own), usualOf(beyond(group, around, { W, H, label, known }), own)]
    if (!inside || !cloth || apart(inside, cloth) > SHEER) continue
    for (const i of group) {
      label[i] = around
      firm[i] = 0
    }
    for (const i of shown) known[i] = 1
  }
}

/** The closest cells around a patch in which the photo shows the garment that surrounds it. */
function beyond(group: number[], around: number, { W, H, label, known }: { W: number; H: number; label: Int8Array; known: Uint8Array }): number[] {
  const met = new Set(group)
  const found: number[] = []
  let front = group
  for (let step = 0; step < RIM && front.length; step++) {
    const next: number[] = []
    for (const i of front) {
      const c = i % W
      for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || met.has(j) || label[j] !== around) continue
        met.add(j)
        if (known[j]) found.push(j)
        else next.push(j)
      }
    }
    front = next
  }
  return found
}

/** A boot has no gap below its upper edge. */
export function closeBoots({ roll: { columns: W, rows: H, triangle } }: Look, { label, tone }: Back, shoe: number): void {
  for (let c = 0; c < W; c++) {
    let above = -1
    let run = 0
    for (let r = 0; r < H; r++) {
      const i = r * W + c
      if (label[i] === shoe) {
        if (++run > 5) above = i
      } else if (above >= 0 && triangle[i] >= 0 && label[i] < 0) {
        label[i] = shoe
        for (let k = 0; k < 3; k++) tone[i * 3 + k] = tone[above * 3 + k]
      } else run = 0
    }
  }
}

/** Longest stretch along the body that is bridged, in cells. */
const BRIDGE = 130

/** Behind a hand or a crossed arm the cloth goes on as it does above and below. */
function bridge({ roll, known, mixed }: Look, label: Int8Array, tone: Float32Array, wide: Float32Array, usual: number[][]): void {
  const { columns: W, rows: H, triangle } = roll
  // beside a badge the wider surroundings tell more about the cloth
  const calm = (i: number): ArrayLike<number> => {
    const [near, far] = [tone, wide].map((t) => t.subarray(i * 3, i * 3 + 3))
    const own = usual[label[i]]
    // a blouse in an open coat has a colour of its own, all around this place
    if (own && apart(far, own) > OTHER && apart(near, far) < ALIKE) return near
    // at the hem of what lies above, the picture shows some of that as well
    if (own && apart(near, own) > 14 && (mixed[i] || usual.some((other, g) => g !== label[i] && apart(near, other) < 0.6 * apart(near, own)))) return own
    return own && apart(near, own) > apart(far, own) + 4 ? (apart(far, own) < 12 ? own : far) : near
  }
  const turns = turnsOf(known, label, W, H, calm)
  for (let c = 0; c < W; c++) {
    let last = -1
    for (let r = 0; r < H; r++) {
      const i = r * W + c
      if (!known[i]) continue
      const turn = turns.get(i)
      if (last >= 0 && r - last > 1 && r - last <= BRIDGE)
        for (let q = last + 1; q < r; q++) {
          const j = q * W + c
          if (triangle[j] < 0) continue
          const t = (q - last) / (r - last)
          const [a, b] = [last * W + c, i]
          // between two garments skin may show, as it does beside the hand
          if (label[a] !== label[b] && label[a] >= 0 && label[b] >= 0) {
            const beside = besides(known, label, q * W, c, W)
            if (beside >= 0 && label[beside] !== label[t < 0.5 ? a : b]) {
              label[j] = label[beside]
              for (let k = 0; k < 3; k++) tone[j * 3 + k] = tone[beside * 3 + k]
              continue
            }
          }
          label[j] = label[t < 0.5 ? a : b]
          const whole = turn === undefined ? null : calm(t < turn ? a : b)
          const [one, two] = whole ? [whole, whole] : label[a] === label[b] ? [calm(a), calm(b)] : [calm(t < 0.5 ? a : b), calm(t < 0.5 ? a : b)]
          for (let k = 0; k < 3; k++) tone[j * 3 + k] = one[k] * (1 - t) + two[k] * t
        }
      last = r
    }
  }
}

/** An edge that differs this much from the cloth behind it is glare, and does not fade into the hidden side. */
const GLARE = 16
/** Colours further apart than this are two cloths of one garment, as an open jacket and its shirt. */
const OTHER = 25
/** Colours closer than this are the same cloth. */
const ALIKE = 8

/**
 * Where one cloth of a garment ends and the next begins behind a crossed arm. Their border runs straight from where it is
 * above to where it is below. Fraction of the way down, by the first cell that shows again.
 */
function turnsOf(known: Uint8Array, label: Int8Array, W: number, H: number, calm: (i: number) => ArrayLike<number>): Map<number, number> {
  const turns = new Map<number, number>()
  const above = new Int32Array(W).fill(-1)
  for (let r = 0; r < H; r++) {
    // the hidden stretch that ends in this row or close to it, per column
    for (let c = 0; c < W; c++) {
      const i = r * W + c
      if (!known[i]) continue
      const a = above[c]
      above[c] = r
      if (a < 0 || r - a < 2 || r - a > BRIDGE || label[a * W + c] !== label[i] || label[i] < 0) continue
      if (apart(calm(a * W + c), calm(i)) > OTHER) turns.set(i, a)
    }
  }
  const columns = new Map<number, number>()
  for (const [i, a] of turns) columns.set(i % W, Math.max(columns.get(i % W) ?? 0, i - a))
  for (const [i, a] of turns) {
    const [top, c] = [calm(a * W + (i % W)), i % W]
    // on which side the upper cloth goes on, and how far it is to the ends of this stretch
    const reach = [-1, 1].map((way) => {
      let d = 1
      while (d < W / 4 && columns.has((c + way * d + W) % W)) d++
      const next = (c + way * d + W) % W
      let q = a
      while (q >= 0 && !(known[q * W + next] && label[q * W + next] === label[i])) q--
      let below = (i / W) | 0
      while (below < H && !(known[below * W + next] && label[below * W + next] === label[i])) below++
      const like = (row: number) => row >= 0 && row < H && apart(calm(row * W + next), top) < OTHER / 2
      return { d, upper: like(q) && like(below) }
    })
    const [left, right] = reach
    const upper = left.upper && right.upper ? 1 : left.upper ? right.d / (left.d + right.d) : right.upper ? left.d / (left.d + right.d) : 0.5
    turns.set(i, upper)
  }
  return turns
}

/** The nearest cell of the same row that the photo shows, up to a hand's width away, or -1. */
function besides(known: Uint8Array, label: Int8Array, row: number, c: number, W: number): number {
  for (let d = 1; d < 60; d++) for (const i of [row + ((c + d) % W), row + ((c + W - d) % W)]) if (known[i] && label[i] > -2) return i
  return -1
}

/** Middle colour of a garment over everything the photo shows of it, sleeves included, linear. */
export function usualTones(looks: Look[], garments: number): number[][] {
  return Array.from({ length: garments }, (_, g) => {
    const picks: number[][] = [[], [], []]
    const middle: number[][] = [[], [], []]
    for (const { roll, known, label, own } of looks)
      for (let i = 0; i < known.length; i += 3) {
        if (!known[i] || label[i] !== g) continue
        // an open jacket shows its shirt in the middle of the front
        const front = roll.part === TRUNK && Math.abs(((i % roll.columns) + 0.5) / roll.columns - 0.5) < 0.1
        for (let k = 0; k < 3; k++) (front ? middle : picks)[k].push(own[i * 3 + k])
      }
    return (picks[0].length > 200 ? picks : middle).map((p) => (p.length ? p.sort((x, y) => x - y)[p.length >> 1] : 0.3))
  })
}

/** Metres over which the edge of the visible part blends into the hidden one. A stripe ends, a shadow fades. */
const fade = (e: End) => 0.06 - (e.soft ? 0 : 0.052 * smoothstep(8, 24, apart(e.near, e.wide)))

/** How much skin beside denim has turned it purple. */
function blushed(colour: number[], usual: number[]): number {
  const [, warm, cold] = linearToLab(usual[0], usual[1], usual[2])
  return cold < -10 ? smoothstep(5, 11, linearToLab(colour[0], colour[1], colour[2])[1] - warm) : 0
}

/** Whether a colour (linear) can be the usual one of the garment in other light, or worn: a lit flap, a bleached thigh. */
export function sameCloth(colour: number[], usual: number[]): boolean {
  const [a, b] = [colour, usual].map((c) => c.map((v) => Math.log(v + 0.006)))
  if (sameDye(a, b, 0.9, 0.5) || isLamp(b, a)) return true
  const [, warm, cold] = linearToLab(usual[0], usual[1], usual[2])
  const [, , blue] = linearToLab(colour[0], colour[1], colour[2])
  // denim fades and gathers dirt, but it stays bluish
  return cold < -10 && cold < 1.3 * warm && blue < 4 && Math.abs(a[1] - b[1]) < 2.2
}

/** How different two linear colours look. Lightness counts less, because light changes it. */
export function apart(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const p = linearToLab(a[0], a[1], a[2])
  const q = linearToLab(b[0], b[1], b[2])
  return Math.hypot((p[0] - q[0]) * 0.6, p[1] - q[1], p[2] - q[2])
}

/**
 * The two edges of the visible part speak for the back as long as they agree: stripes and colour blocks run
 * around. Where they differ, or where most of the front looks different at that height, they show a glare, a
 * pocket or the shirt below, and the garment as a whole decides. `collar` is 1 near the neck, where scarves,
 * hair and collars hide the cloth.
 */
function agreed(a: End | null, b: End | null, usual: number[], collar: number, share: (colour: number[]) => number): [End | null, End | null] {
  const doubt = a && b ? smoothstep(8, 18, apart(a.wide, b.wide)) : 1
  const settle = (e: End | null): End | null => {
    if (!e) return null
    const off = apart(e.wide, usual)
    // small differences are light that was left over, large ones a stripe or a block of colour
    const s = Math.max(0.8 * smoothstep(14, 7, off), Math.max(doubt, collar, smoothstep(0.55, 0.35, share(e.wide))) * smoothstep(4, 14, off))
    // a narrow stripe at the side of a leg ends there, and a collar does not colour the nape
    const stripe = smoothstep(10, 18, apart(e.near, usual)) * smoothstep(0.35, 0.2, share(e.near))
    const soft = off > 7 && sameCloth(e.wide, usual)
    const wide = Math.max(s, stripe, soft ? 0.94 : 0, blushed(e.wide, usual))
    const skin = blushed(e.near, usual)
    const near = Math.max(skin, collar * smoothstep(8, 18, apart(e.near, usual)))
    return { ...e, soft, wide: e.wide.map((v, k) => v * (1 - wide) + usual[k] * wide), near: e.near.map((v, k) => v * (1 - near) + usual[k] * near) }
  }
  return [settle(a), settle(b)]
}

/** Rows on both sides that tell what is usual at an edge. What takes up fewer than half of them is a mark. */
const MARK = 32

/**
 * A badge, a print or a frayed tear that lies at the edge of the visible part would run around the back as a stripe.
 * Whatever is short and shows on one side only takes the tone of the rows around it. `across` tells whether the visible
 * part has the colour of this end all across, as the stripes at the end of a sleeve do.
 */
export function withoutMarks(ends: (Pick<End, 'label' | 'near' | 'wide'> | null)[][], across: (end: Pick<End, 'label' | 'near'>, row: number) => boolean = () => false): void {
  const calm = ends.map((side) =>
    side.map((end, r) => {
      if (!end || end.label < 0) return null
      const rows = side.slice(Math.max(0, r - MARK), r + MARK + 1).filter((e) => e?.label === end.label)
      const middle = (key: 'near' | 'wide') => [0, 1, 2].map((k) => rows.map((e) => e?.[key][k] ?? 0).sort((a, b) => a - b)[rows.length >> 1])
      return rows.length < MARK ? null : { near: middle('near'), wide: middle('wide') }
    }),
  )
  const was = ends.map((side) => side.slice())
  ends.forEach((side, e) =>
    side.forEach((end, r) => {
      const usual = calm[e][r]
      if (!end || !usual) return
      const other = was[1 - e][r]
      const marked = (key: 'near' | 'wide') => apart(end[key], usual[key]) > 10 && !(other?.label === end.label && apart(other.near, end.near) < 14)
      const [near, wide] = [marked('near'), marked('wide')]
      if ((near || wide) && !across(end, r)) side[r] = { ...end, near: near ? usual.near : end.near, wide: wide || near ? usual.wide : end.wide }
    }),
  )
}

/** By how much (Lab) the edge of what is seen differs more from its middle than its wider surroundings do, where those are half shirt. */
const NARROW = 8

/**
 * Arms crossed in front of an open jacket end the visible part at the shirt, which does not go on around the back.
 * Where most rows end in another cloth than the one in their middle, the others take the tone of those above and below.
 */
export function withoutShirt(ends: (Pick<End, 'label' | 'near' | 'wide'> | null)[], middle: (Pick<End, 'label' | 'wide'> | null)[]): void {
  const off = ends.map((end, r) => {
    const core = middle[r]
    return end && core && end.label === core.label && end.label >= 0 ? apart(end.wide, core.wide) : -1
  })
  // where little of the jacket shows, its wider surroundings are half shirt
  const narrow = ends.map((end, r) => off[r] >= 0 && apart(end!.near, middle[r]!.wide) > off[r] + NARROW)
  const outer = off.filter((v) => v > 14).length
  if (outer < 25 || outer < off.filter((v) => v >= 0 && v < 9).length) return
  const was = ends.slice()
  ends.forEach((end, r) => {
    if (!end || off[r] < 0 || (off[r] > 11 && !narrow[r])) return
    const next = (way: 1 | -1) => {
      for (let q = r; q >= 0 && q < was.length; q += way) if (was[q]?.label === end.label && off[q] > 14 && !narrow[q]) return q
      return -1
    }
    const [up, down] = [next(-1), next(1)]
    const [a, b] = [was[up < 0 ? down : up], was[down < 0 ? up : down]]
    if (!a || !b) return
    const t = up < 0 || down < 0 ? 0 : (r - up) / Math.max(1, down - up)
    const between = (key: 'near' | 'wide') => a[key].map((v, k) => v * (1 - t) + b[key][k] * t)
    ends[r] = { ...end, near: off[r] > 11 ? end.near : between('near'), wide: between('wide') }
  })
}

/** Metres from one cell to another of the same row, going up in columns. */
function distance(arc: Float32Array, whole: number, from: number, to: number): number {
  const d = arc[to] - arc[from]
  return d > 0 ? d : d + whole
}

function widest(known: Uint8Array, row: number, W: number): { start: number; count: number } | null {
  let anchor = -1
  for (let c = 0; c < W && anchor < 0; c++) if (known[row + c]) anchor = c
  if (anchor < 0) return null
  let best = { start: anchor, count: 0 }
  let run = 0
  for (let k = 1; k <= W; k++) {
    if (k < W && !known[row + ((anchor + k) % W)]) run++
    else {
      if (run > best.count) best = { start: (anchor + k - run + W) % W, count: run }
      run = 0
    }
  }
  return best
}

/** Most frequent label within a centimetre and a half, and the nearest one where a row shows nothing. */
function calmLabels(values: (number | null)[]): (number | null)[] {
  const n = values.length
  const out = values.map((_, r) => {
    const votes = new Map<number, number>()
    for (let q = Math.max(0, r - 8); q <= Math.min(n - 1, r + 8); q++) {
      const v = values[q]
      if (v !== null) votes.set(v, (votes.get(v) ?? 0) + 1)
    }
    return votes.size ? [...votes].reduce((a, b) => (b[1] > a[1] ? b : a))[0] : null
  })
  const full = out.slice()
  for (let r = 0; r < n; r++) {
    if (full[r] !== null) continue
    for (let d = 1; d < n; d++) {
      const v = out[r - d] ?? out[r + d] ?? null
      if (v !== null) {
        full[r] = v
        break
      }
    }
  }
  return full
}

/** Rows from the top of a roll within which an arm can leave the trunk. Bare skin further down is a waist. */
const ARMPIT = 125

interface Section {
  label: number
  from: number
}

/** Pieces from top to bottom. Strips of less than two and a half centimetres are edges and creases, not garments. */
function sections(profile: (number | null)[], limb: boolean): Section[] {
  const list: { label: number; from: number; to: number }[] = []
  profile.forEach((v, r) => {
    if (v === null) return
    const last = list[list.length - 1]
    if (last?.label === v) last.to = r + 1
    else list.push({ label: v, from: r, to: r + 1 })
  })
  const thin = () => list.findIndex((s) => s.to - s.from < 12)
  for (let k = thin(); k >= 0 && list.length > 1; k = thin()) {
    const [s] = list.splice(k, 1)
    const above = list[k - 1]
    const below = list[k]
    if (above && below && above.label === below.label) {
      above.to = below.to
      list.splice(k, 1)
    } else if (above) above.to = s.to
    else below.from = s.from
  }
  // skin between two pieces of the same garment is the opening for an arm or a tear, not a gap that runs around
  for (let k = 1; k + 1 < list.length; k++) {
    if (list[k].label >= 0 || list[k - 1].label !== list[k + 1].label) continue
    if (!limb && (list[k].to - list[k].from > 75 || list[k].from > ARMPIT)) continue
    list[k - 1].to = list[k + 1].to
    list.splice(k--, 2)
  }
  if (list.length) list[0].from = 0
  return list
}

interface Border {
  label: number
  /** First row on the left and on the right end of the hidden part. */
  left: number
  right: number
}

/** Joins the pieces on both sides into bands that run around the back. The side with more pieces leads. */
function matched([a, b]: Section[][], rows: number): Border[] {
  const swap = b.length > a.length
  const [lead, other] = swap ? [b, a] : [a, b]
  let free = 0
  return lead.map(({ label, from }, k) => {
    let at = from
    if (k > 0) {
      // where the other side ends with the piece above, this one begins beyond the end of the roll
      if (k === lead.length - 1 && other.length && other[other.length - 1].label === lead[k - 1].label && rows - from < 60) at = rows
      for (let q = free; q < other.length; q++) {
        if (other[q].label !== label || Math.abs(other[q].from - from) > 110) continue
        at = other[q].from
        free = q + 1
        break
      }
    }
    return swap ? { label, left: at, right: from } : { label, left: from, right: at }
  })
}

function sectionAt(plan: Border[], r: number, t: number): number {
  const s = smoothstep(0, 1, t)
  for (let k = plan.length - 1; k > 0; k--) if (r >= plan[k].left + s * (plan[k].right - plan[k].left)) return plan[k].label
  return plan[0]?.label ?? -1
}

/** Rows that a collar at the back rises above the shoulder joint. */
export const COLLAR = 22
/** Largest distance in rows between skin and cloth that meet. */
const NEAR = 8
/** Cells beside the middle of the armhole that a top with sleeves always covers: hair hid the neckline there. */
const COVERED = 20
/** Rows from the top in which the neckline is looked for. */
const NECK = 90

/** Rows by which the collar of a shirt, a polo or a coat reaches above the usual neckline beside the neck at least, and those by which it stands up behind: no less and no more. */
const STANDS = [3, 9, 16]

/** The row in which the armholes begin, 0 without any. They tell where the shoulders are. */
export function shoulderRow({ columns: W, rows: H, triangle }: Look['roll']): number {
  for (let r = NECK >> 2; r < H; r++) for (let c = 0; c < W; c++) if (triangle[r * W + c] < 0 && triangle[(r >> 1) * W + c] >= 0) return r
  return 0
}

/**
 * The neckline goes on around the back from where the photo shows it on both sides, instead of up to the ears. What has
 * sleeves also covers the shoulders, even if hair hides them. Tells whether it is the collar of a shirt.
 */
export function neckline({ roll, known }: Pick<Look, 'roll' | 'known'>, label: Int8Array, sleeves: { garment: number; colour: number[]; tone: Float32Array } | null = null): boolean {
  const { columns: W, rows: H, triangle } = roll
  if (H <= NECK) return false
  const top = Array.from({ length: W }, (_, c) => {
    for (let r = 0; r < NECK; r++) if (known[r * W + c]) return r
    return -1
  })
  // hair over a shoulder hides where the cloth begins: only skin right above it shows the border
  const border = top.map((t, c) => {
    if (t < 0) return -1
    let skin = -NEAR
    for (let r = t; r < NECK; r++) {
      if (!known[r * W + c]) continue
      if (label[r * W + c] < 0) skin = r
      else return r - skin < NEAR ? r : -1
    }
    return -1
  })
  const shown = sleeves !== null && border.filter((r) => r >= 0).length > 20
  const gap = widest(Uint8Array.from(shown ? border : top, (t) => (t >= 0 ? 1 : 0)), 0, W)
  if (!gap || gap.count < W * 0.25) return false
  // a high collar that closes in front is as high behind
  const middle = (gap.start + (gap.count >> 1) + (W >> 1)) % W
  let first = 0
  while (first < NECK && triangle[first * W + middle] < 0) first++
  const throat = [0, 2, 4, 6].map((d) => label[(first + d) * W + middle])
  if (throat.every((l) => l >= 0)) return false
  const borders = [-1, 1].map((side) => {
    const rows: number[] = []
    for (let d = 0; d < (sleeves ? 60 : 8) && rows.length < 8; d++) {
      const c = side < 0 ? (gap.start - 1 - d + W) % W : (gap.start + gap.count + d) % W
      for (let r = 0; r < NECK; r++)
        if (known[r * W + c] && label[r * W + c] >= 0) {
          if (!shown || border[c] >= 0) rows.push(r)
          break
        }
    }
    return rows.sort((a, b) => a - b)[rows.length >> 1] ?? -1
  })
  if (sleeves && borders.some((b) => b >= 0)) borders.forEach((b, n) => b < 0 && (borders[n] = borders[1 - n]))
  if (borders.some((b) => b < 0)) return false
  const shoulder = shoulderRow(roll)
  if (!shoulder) return false
  // the collar of a shirt stands up beside the neck, and is as high behind
  const plain = Math.max(0, shoulder - COLLAR)
  const cloth = Array.from({ length: W }, (_, c) => {
    for (let r = 0; r < NECK; r++) if (known[r * W + c] && label[r * W + c] >= 0) return r
    return -1
  })
  const stands = shown ? plain - Math.min(...collarLine(cloth).filter((r) => r >= 0)) : 0
  const back = stands >= STANDS[0] ? plain - Math.min(Math.max(stands, STANDS[1]), STANDS[2]) : plain
  // the seam of the shoulder lies above the armhole, and there the neckline has come to its height at the back
  const rise = [-1, 1].map((side) => {
    if (!shown) return 0.16
    for (let k = 0; k < gap.count >> 1; k++) {
      const c = side < 0 ? (gap.start + gap.count - 1 - k) % W : (gap.start + k) % W
      if (triangle[shoulder * W + c] < 0) return Math.max(4, k - COVERED) / gap.count
    }
    return 0.16
  })
  for (let k = 0; k < gap.count; k++) {
    const t = (k + 1) / (gap.count + 1)
    const between = borders[0] + (borders[1] - borders[0]) * smoothstep(0, 1, t)
    const line = between + (back - between) * smoothstep(0, rise[1], t) * smoothstep(1, 1 - rise[0], t)
    const c = (gap.start + k) % W
    for (let r = 0; r < line; r++) if (!known[r * W + c] && label[r * W + c] >= 0) label[r * W + c] = -1
    if (sleeves)
      for (let r = Math.max(0, Math.ceil(line)); r < NECK; r++) {
        const i = r * W + c
        if (triangle[i] < 0 || known[i] || label[i] !== -1) continue
        label[i] = sleeves.garment
        sleeves.tone.set(sleeves.colour, i * 3)
      }
  }
  return back < plain
}

/** Small hidden places inside the visible part (behind a hand, in a deep fold) blend the tones around them. */
function holes({ roll }: Look, label: Int8Array, tone: Float32Array): void {
  const { columns: W, rows: H, triangle } = roll
  let front: number[] = []
  for (let i = 0; i < W * H; i++) if (label[i] > -2) front.push(i)
  const order: number[] = []
  while (front.length) {
    const next: number[] = []
    for (const i of front) {
      const c = i % W
      const r = (i / W) | 0
      for (const j of [r * W + ((c + 1) % W), r * W + ((c + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || triangle[j] < 0 || label[j] > -2) continue
        label[j] = label[i]
        for (let k = 0; k < 3; k++) tone[j * 3 + k] = tone[i * 3 + k]
        order.push(j)
        next.push(j)
      }
    }
    front = next
  }
  // several rounds of averaging over the hole itself, there and back
  const reversed = order.slice().reverse()
  for (let round = 0; round < 16; round++)
    for (const j of round % 2 ? order : reversed) {
      const c = j % W
      const r = (j / W) | 0
      for (let k = 0; k < 3; k++) {
        let sum = 0
        let n = 0
        for (const q of [r * W + ((c + 1) % W), r * W + ((c + W - 1) % W), j - W, j + W]) {
          if (q < 0 || q >= W * H || triangle[q] < 0 || label[q] !== label[j]) continue
          sum += tone[q * 3 + k]
          n++
        }
        if (n) tone[j * 3 + k] = sum / n
      }
    }
}

/** Cells that went to another garment take its tone from the nearest cells that belonged to it before. */
function retone({ roll: { columns: W, rows: H } }: Look, before: Int8Array, label: Int8Array, tone: Float32Array): void {
  let front: number[] = []
  const open = Uint8Array.from(label, (l, i) => (l !== before[i] ? 1 : 0))
  for (let i = 0; i < label.length; i++) if (!open[i] && label[i] > -2) front.push(i)
  while (front.length) {
    const next: number[] = []
    for (const i of front) {
      const c = i % W
      for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || !open[j] || label[j] !== label[i]) continue
        open[j] = 0
        for (let k = 0; k < 3; k++) tone[j * 3 + k] = tone[i * 3 + k]
        next.push(j)
      }
    }
    front = next
  }
}

/** Takes the last steps between rows out of the hidden side. What lies on the cloth, as a white scarf on a black coat, does not run into it. */
export function settle({ roll, known }: Look, label: Int8Array, tone: Float32Array, usual: number[][] = []): void {
  const { columns: W, rows: H, triangle } = roll
  for (const g of new Set(label)) {
    if (g === -2) continue
    const own = usual[g]
    const mask = Float32Array.from(label, (l, i) => (l === g && triangle[i] >= 0 && !(own && known[i] && apart(tone.subarray(i * 3, i * 3 + 3), own) > OTHER) ? 1 : 0))
    const amount = blur(mask, W, H, 3, 4)
    for (let k = 0; k < 3; k++) {
      const sum = blur(
        mask.map((m, i) => m * tone[i * 3 + k]),
        W,
        H,
        3,
        4,
      )
      for (let i = 0; i < W * H; i++) if (mask[i] && !known[i]) tone[i * 3 + k] = sum[i] / Math.max(1e-6, amount[i])
    }
  }
}
