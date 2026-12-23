/**
 * What the hidden side of the clothes looks like from afar: which garment lies where, and in which tone. Both
 * run level around the body from one edge of the visible part to the other, so that hems, belts, stripes and
 * colour blocks close at the back.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { blur, type Look } from './look'
import { CELL, TRUNK } from './unroll'

export interface Back {
  /** Garment per cell, -1 for skin, on the visible and on the hidden side. */
  label: Int8Array
  /** Calm colour of the cloth around each cell (linear RGB), 0 where there is none. */
  tone: Float32Array
}

/** Cells over which tones are averaged: far around the body, little along it. */
const AROUND = 9
const ALONG = 4

interface End {
  label: number
  near: number[]
  wide: number[]
}

export function backOf(look: Look, usual: number[][]): Back {
  const { roll, known, label: seen, own } = look
  const { columns: W, rows: H, triangle, arc, girth } = roll
  const cells = W * H
  const label = new Int8Array(cells).fill(-2)
  const tone = new Float32Array(cells * 3)
  const wide = new Float32Array(cells * 3)
  const labels = [...new Set(seen.filter((_, i) => known[i] > 0))]
  for (const g of labels) {
    const mask = Float32Array.from(seen, (l, i) => (l === g && known[i] ? 1 : 0))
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
        for (let i = 0; i < cells; i++) if (mask[i]) into[i * 3 + k] = sum[i] / amount[i]
      }
    }
  }
  for (let i = 0; i < cells; i++) if (known[i]) label[i] = seen[i]

  bridge(look, label, tone)

  // the widest hidden stretch of every row and what lies at its two ends
  const gaps = Array.from({ length: H }, (_, r) => widest(known, r * W, W))
  const endOf = (i: number): End => ({ label: seen[i], near: [0, 1, 2].map((k) => tone[i * 3 + k]), wide: [0, 1, 2].map((k) => wide[i * 3 + k]) })
  const ends = [0, 1].map((e) =>
    gaps.map((g, r) => {
      if (!g) return null
      return endOf(r * W + ((g.start + (e === 0 ? -1 : g.count) + W) % W))
    }),
  )
  const profiles = ends.map((side) => calmLabels(side.map((e) => (e ? e.label : null))))
  const plan = matched(profiles.map(sections), H)
  const toneAt = (e: number, r: number, g: number): End | null => {
    // a slanted hem: take the tone of this garment from the nearest row that shows it
    for (let d = 0; d < H; d++)
      for (const q of [r - d, r + d]) {
        const end = ends[e][q]
        if (end?.label === g) return end
      }
    return null
  }
  /** Share of the front at this height that has about this colour. */
  const share = (r: number, g: number, colour: number[]) => {
    let hits = 0
    let rows = 0
    for (let q = Math.max(0, r - 8); q <= Math.min(H - 1, r + 8); q += 4, rows++)
      for (let c = 0; c < W; c += 4) {
        const i = q * W + c
        if (known[i] && seen[i] === g && apart(wide.subarray(i * 3, i * 3 + 3), colour) < 12) hits++
      }
    return (hits * 8) / (rows * W)
  }
  const cache = new Map<number, [End | null, End | null]>()
  const pair = (r: number, g: number) => {
    const key = r * 64 + g + 2
    let p = cache.get(key)
    if (!p) {
      p = [toneAt(0, r, g), toneAt(1, r, g)]
      if (g >= 0) p = agreed(p[0], p[1], usual[g], roll.part === TRUNK ? smoothstep(0.15, 0.06, r * CELL) : 0, (c) => share(r, g, c))
      cache.set(key, p)
    }
    return p
  }
  for (let r = 0; r < H; r++) {
    const gap = gaps[r] ?? { start: 0, count: W }
    const row = r * W
    const from = row + ((gap.start + W - 1) % W)
    const total = gap.count >= W ? girth[r] : distance(arc, girth[r], from, row + ((gap.start + gap.count) % W))
    for (let k = 0; k < gap.count; k++) {
      const i = row + ((gap.start + k) % W)
      if (triangle[i] < 0 || label[i] > -2) continue
      const way = gap.count >= W ? (arc[i] / Math.max(1e-6, girth[r])) * total : distance(arc, girth[r], from, i)
      const t = total > 0 ? way / total : 0.5
      const g = sectionAt(plan, r, t)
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
  holes(look, label, tone)
  settle(look, label, tone)
  return { label, tone }
}

/** Longest stretch along the body that is bridged, in cells. */
const BRIDGE = 130

/** Behind a hand or a crossed arm the cloth goes on as it does above and below. */
function bridge({ roll, known }: Look, label: Int8Array, tone: Float32Array): void {
  const { columns: W, rows: H, triangle } = roll
  for (let c = 0; c < W; c++) {
    let last = -1
    for (let r = 0; r < H; r++) {
      const i = r * W + c
      if (!known[i]) continue
      if (last >= 0 && r - last > 1 && r - last <= BRIDGE)
        for (let q = last + 1; q < r; q++) {
          const j = q * W + c
          if (triangle[j] < 0) continue
          const t = (q - last) / (r - last)
          const [a, b] = [last * W + c, i]
          label[j] = label[t < 0.5 ? a : b]
          const same = label[a] === label[b]
          for (let k = 0; k < 3; k++) tone[j * 3 + k] = same ? tone[a * 3 + k] * (1 - t) + tone[b * 3 + k] * t : tone[(t < 0.5 ? a : b) * 3 + k]
        }
      last = r
    }
  }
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
const fade = (e: End) => 0.03 - 0.022 * smoothstep(8, 24, apart(e.near, e.wide))

/** How different two linear colours look. Lightness counts less, because light changes it. */
function apart(a: ArrayLike<number>, b: ArrayLike<number>): number {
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
    if (off < 4) return e
    const s = Math.max(doubt, collar, smoothstep(0.55, 0.35, share(e.wide))) * smoothstep(4, 14, off)
    return { ...e, wide: e.wide.map((v, k) => v * (1 - s) + usual[k] * s) }
  }
  return [settle(a), settle(b)]
}

/** Metres from one cell to another of the same row, going up in columns. */
function distance(arc: Float32Array, whole: number, from: number, to: number): number {
  const d = arc[to] - arc[from]
  return d >= 0 ? d : d + whole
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

interface Section {
  label: number
  from: number
}

/** Pieces from top to bottom. Strips of less than two and a half centimetres are edges and creases, not garments. */
function sections(profile: (number | null)[]): Section[] {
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

/** Takes the last steps between rows out of the hidden side. */
export function settle({ roll, known }: Look, label: Int8Array, tone: Float32Array): void {
  const { columns: W, rows: H, triangle } = roll
  for (const g of new Set(label)) {
    if (g === -2) continue
    const mask = Float32Array.from(label, (l, i) => (l === g && triangle[i] >= 0 ? 1 : 0))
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
