/**
 * Shoes come in pairs and look alike on both sides, so hidden places copy from the mirrored place, first on the
 * same shoe, then on the other one. Leather is only taken from leather: a colourful sock, the laces or a glimpse
 * of the floor next to the shoe are not repeated on its heel.
 */
import type { Back } from './back'
import { settle } from './back'
import { blur, type Look } from './look'
import { emptyFill, spread, type Fill } from './quilt'

/** Above this height at rest (metres) begins what is worn at the ankle. */
const ANKLE = 0.075
/** Up to here a closed shoe has no gaps. */
const CLOSED = 0.05
/** Below this one the sole. */
const SOLE = 0.014

interface Side {
  back: Back
  fill: Fill
}

/** `heights` holds the height at rest of every cell of the two foot rolls. */
export function pairShoes(looks: Look[], heights: Float32Array[], shoe: number): Side[] {
  const { leather, tone, sole } = colours(looks, heights, shoe)
  const clean = looks.map(({ known, label, lab }) => Uint8Array.from(known, (k, i) => (k && label[i] === shoe && far(lab, i, leather) < 20 ? 1 : 0)))
  // shoes that leave much of the foot bare stay open, all others close around the toes
  const open = openness(looks, heights) > 0.35
  return looks.map((look, side) => {
    const { columns: W, rows: H, triangle } = look.roll
    const { label: seen, own } = look
    const known = open ? look.known : Uint8Array.from(look.known, (k, i) => (k && (heights[side][i] > CLOSED || seen[i] === shoe) ? 1 : 0))
    const label = Int8Array.from(triangle, (t, i) => {
      if (t < 0) return -2
      if (known[i]) return seen[i]
      // bare on one side is bare on the other
      const m = mirror(i, W)
      return known[m] && seen[m] < 0 && (open || heights[side][i] > CLOSED) ? -1 : shoe
    })
    const fill = emptyFill(W * H)
    const calm = calmOwn(look, label)
    const other = looks[1 - side]
    const [W2, H2] = [other.roll.columns, other.roll.rows]
    const set = (i: number, j: number, mirrored: number, foreign: boolean) => {
      const width = foreign ? W2 : W
      fill.c1[i] = j % width
      fill.r1[i] = (j / width) | 0
      fill.flips[i] = mirrored
      fill.other[i] = foreign ? other.roll.part + 1 : 0
      fill.share[i] = 1
    }
    /** The same place on the other shoe, which is its mirror image. */
    const across = (c: number, r: number) => Math.min(H2 - 1, Math.floor(((r + 0.5) / H) * H2)) * W2 + Math.min(W2 - 1, Math.floor(((c + 0.5) / W) * W2))
    for (let i = 0; i < W * H; i++) {
      if (label[i] < 0) continue
      if (known[i]) {
        set(i, i, 0, false)
        continue
      }
      const c = i % W
      const r = (i / W) | 0
      const ankle = heights[side][i] > ANKLE
      const good = (s: number, j: number) => (ankle ? looks[s].known[j] && looks[s].label[j] === label[i] : clean[s][j])
      const under = heights[side][i] < SOLE || (heights[side][i] < 0.03 && Math.abs((c + 0.5) / W - 0.5) > 0.36)
      for (let d = 0; d < H && fill.share[i] < 0; d++)
        for (const q of d ? [r + d, r - d] : [r]) {
          if (q < 0 || q >= H) continue
          const same = q * W + c
          if (good(side, mirror(same, W))) set(i, mirror(same, W), 1, false)
          else if (good(1 - side, across(W - 1 - c, q))) set(i, across(W - 1 - c, q), 1, true)
          else if (good(side, same)) set(i, same, 0, false)
          else if (good(1 - side, across(c, q))) set(i, across(c, q), 0, true)
          else continue
          break
        }
      const colour = under ? sole : tone
      for (let k = 0; k < 3; k++) calm[i * 3 + k] = ankle && fill.share[i] > 0 ? sourceTone(looks, fill, i, side, k) : colour[k]
    }
    for (let i = 0; i < own.length; i++) if (!(calm[i] > 0)) calm[i] = tone[i % 3]
    settle(look, label, calm)
    spread(look, label, fill)
    return { back: { label, tone: calm }, fill }
  })
}

/** Share of bare skin in what the photo shows of the feet. */
function openness(looks: Look[], heights: Float32Array[]): number {
  let [bare, all] = [0, 0]
  looks.forEach(({ known, label }, s) =>
    known.forEach((k, i) => {
      if (!k || heights[s][i] > CLOSED) return
      all++
      if (label[i] < 0) bare++
    }),
  )
  return all ? bare / all : 0
}

/** Column 0 lies below the foot and the middle on top of it: left and right mirror each other. */
const mirror = (i: number, W: number) => i - (i % W) + W - 1 - (i % W)

const far = (lab: ArrayLike<number>, i: number, to: number[]) => Math.hypot((lab[i * 3] - to[0]) * 0.5, lab[i * 3 + 1] - to[1], lab[i * 3 + 2] - to[2])

function sourceTone(looks: Look[], fill: Fill, i: number, side: number, k: number): number {
  const from = looks[fill.other[i] ? 1 - side : side]
  return Math.max(0.002, from.own[(fill.r1[i] * from.roll.columns + fill.c1[i]) * 3 + k])
}

/** Colour of the visible cloth without its fine detail. */
function calmOwn({ roll, known, own }: Look, label: Int8Array): Float32Array {
  const { columns: W, rows: H } = roll
  const mask = Float32Array.from(label, (l, i) => (l >= 0 && known[i] ? 1 : 0))
  const amount = blur(mask, W, H, 3)
  const out = new Float32Array(W * H * 3)
  for (let k = 0; k < 3; k++) {
    const sum = blur(
      mask.map((m, i) => m * own[i * 3 + k]),
      W,
      H,
      3,
    )
    for (let i = 0; i < W * H; i++) if (mask[i]) out[i * 3 + k] = Math.max(0.002, sum[i] / amount[i])
  }
  return out
}

const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]

/** What the shoe is mostly made of (as Lab and linear) and the colour of its sole. */
function colours(looks: Look[], heights: Float32Array[], shoe: number): { leather: number[]; tone: number[]; sole: number[] } {
  const cells: [Look, number][] = []
  const low: [Look, number][] = []
  looks.forEach((look, s) =>
    look.known.forEach((k, i) => {
      if (!k || look.label[i] !== shoe) return
      if (heights[s][i] < SOLE) low.push([look, i])
      else if (heights[s][i] < ANKLE - 0.01) cells.push([look, i])
    }),
  )
  const pick = (from: [Look, number][], key: 'lab' | 'own') => [0, 1, 2].map((c) => middle(from.map(([look, i]) => look[key][i * 3 + c])) ?? 0)
  const all = cells.length > 40 ? cells : [...cells, ...low]
  if (!all.length) return { leather: [30, 0, 0], tone: [0.06, 0.06, 0.06], sole: [0.04, 0.04, 0.04] }
  let leather = pick(all, 'lab')
  let members = all
  for (let round = 0; round < 3; round++) {
    const near = all.filter(([look, i]) => far(look.lab, i, leather) < 18)
    if (near.length < 30) break
    members = near
    leather = pick(near, 'lab')
  }
  const tone = pick(members, 'own')
  return { leather, tone, sole: low.length > 40 ? pick(low, 'own') : tone.map((v) => v * 0.55) }
}
