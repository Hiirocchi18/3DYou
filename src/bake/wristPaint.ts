/** The pictures of a watch or a bracelet: the photo where it shows them, and the same thing going on around the arm. */
import { linearToSrgb, luminance, rgba, type Rgba } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { lightByte } from './lit'
import { longest, type Ring } from './wristRing'
import type { Shown } from './wristFind'
import { AROUND, ROWS } from './wristTube'

export interface RingPicture {
  /** Rows of the picture: they run from the upper edge of the ring to the lower one. */
  height: number
  /** Own colour, linear, and what the photo shows, both against the light on a smooth wrist. */
  own: Float32Array
  look: Float32Array
  /** 1 where the photo shows the ring. */
  sure: Float32Array
}

const EPS = 0.004
/** Columns over which light changes on something as small as a strap. */
const SLOW = 14

/** From this share of the height on, counted from the middle, a cell may be skin beside the ring. */
const EDGE = 0.22

/** Bracelets that touch are told by their rows. Within a row they keep this much of the changes that the photo shows, as a log. */
const CALM = 0.3

const at = (x: number) => ((x % AROUND) + AROUND) % AROUND

/** Mean of a map of logarithms along the ring, over the columns of the same piece that the photo shows. */
function along(log: Float32Array, shareOf: (x: number) => number, height: number, reach: number): Float32Array {
  const out = new Float32Array(log.length)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < AROUND; x++) {
      let [sum, all] = [0, 0]
      for (let q = -reach * 2; q <= reach * 2; q++) {
        const w = shareOf(at(x + q)) * Math.exp(-(q * q) / (2 * reach * reach))
        sum += w * log[y * AROUND + at(x + q)]
        all += w
      }
      out[y * AROUND + x] = all > 0 ? sum / all : 0
    }
  return out
}

/** `strange` tells how unlike skin every cell of the tube is. */
export function ringPicture(ring: Ring, { colors, seen }: Shown, strange: Float32Array): RingPicture {
  const { top, bottom, dial, shown } = ring
  let tallest = 0
  for (let x = 0; x < AROUND; x++) tallest = Math.max(tallest, bottom[x] - top[x])
  const height = clamp(Math.round(tallest * 1.4), 10, 120)
  const n = AROUND * height
  const look = new Float32Array(n * 3)
  const sure = new Float32Array(n)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < AROUND; x++) {
      if (!shown[x]) continue
      // the pixels at the very edge are half skin
      const inset = Math.min(1.6, (bottom[x] - top[x]) * 0.14)
      const v = clamp(lerp(top[x] + inset, bottom[x] - inset, (y + 0.5) / height) - 0.5, 0, ROWS - 1.001)
      const [j, t] = [Math.floor(v), v - Math.floor(v)]
      const [a, b] = [j * AROUND + x, (j + 1) * AROUND + x]
      const w = Math.min(seen[a], seen[b])
      if (w < 0.3) continue
      // skin that reaches over an edge is no part of the ring, inside it there may be anything
      if (Math.abs((y + 0.5) / height - 0.5) > EDGE && Math.min(strange[a], strange[b]) < 0.5) continue
      for (let c = 0; c < 3; c++) look[(y * AROUND + x) * 3 + c] = lerp(colors[a * 3 + c], colors[b * 3 + c], t)
      sure[y * AROUND + x] = smoothstep(0.3, 0.8, w)
    }

  widen(look, sure, height)

  const strapAt = (x: number) => shown[at(x)] > 0 && dial[at(x)] < 0.02
  const caseAt = (x: number) => shown[at(x)] > 0 && dial[at(x)] > 0.98
  const pieces = [strapAt, caseAt].map((is) => ({ is, rows: rowsOf(look, sure, height, is) }))
  const [strap, dialPlate] = pieces
  const plain = strap.rows ?? dialPlate.rows ?? [[0.03, 0.03, 0.03]]
  // slow changes along the ring are its light, quick ones are beads, stitches and links
  const log = new Float32Array(n)
  for (let i = 0; i < n; i++) log[i] = Math.log(luminance(look[i * 3], look[i * 3 + 1], look[i * 3 + 2]) + EPS)
  const own = look.slice()
  for (const { is, rows } of pieces) {
    if (!rows) continue
    const slow = along(log, (x) => (is(x) ? 1 : 0), height, SLOW)
    for (let y = 0; y < height; y++) {
      const [r, g, b] = rows[y]
      const level = Math.log(luminance(r, g, b) + EPS)
      for (let x = 0; x < AROUND; x++) {
        if (!is(x)) continue
        const i = y * AROUND + x
        // what mirrors the sky is far lighter than the usual colour of the ring
        const quick = clamp(log[i] - slow[i], -1.6, 0.9)
        const gain = Math.max(0, Math.exp(level + quick) - EPS) / Math.max(1e-5, luminance(look[i * 3], look[i * 3 + 1], look[i * 3 + 2]))
        const glare = smoothstep(0.5, 1.6, log[i] - level)
        // a photo of a few pixels smears several bracelets into one cuff of all their colours: as even rings they stay apart
        if (ring.stack) {
          for (let c = 0; c < 3; c++) own[i * 3 + c] = rows[y][c] * Math.exp(clamp(quick, -CALM, CALM))
          continue
        }
        for (let c = 0; c < 3; c++) own[i * 3 + c] = lerp(look[i * 3 + c] * gain, (rows[y][c] / Math.max(1e-5, luminance(r, g, b))) * Math.max(0, Math.exp(level + quick) - EPS), glare)
      }
    }
  }
  // where nobody looked the strap goes on, back and forth, and a case keeps its usual colour
  const run = longest(strapAt)
  const spare = run.length > 40 && !ring.stack ? run : null
  for (let x = 0; x < AROUND; x++) {
    let source = -1
    if (spare && dial[x] < 0.5) {
      const inner = { from: spare.from + 10, length: spare.length - 20 }
      const d = at(x - inner.from) % (2 * inner.length - 2)
      source = at(inner.from + (d < inner.length ? d : 2 * inner.length - 2 - d))
    }
    for (let y = 0; y < height; y++) {
      const i = y * AROUND + x
      if (sure[i] >= 1) continue
      const rows = dial[x] > 0.5 && dialPlate.rows ? dialPlate.rows : plain
      const usual = rows[Math.min(rows.length - 1, y)]
      const from = source < 0 ? -1 : y * AROUND + source
      const share = from < 0 ? 0 : sure[from]
      for (let c = 0; c < 3; c++) own[i * 3 + c] = lerp(lerp(usual[c], own[from * 3 + c] ?? 0, share), own[i * 3 + c], sure[i])
    }
  }

  return { height, own, look, sure }
}

/** Cells at the edges that show no ring take the colour of the nearest one of their column that does. */
function widen(look: Float32Array, sure: Float32Array, height: number): void {
  const middle = height >> 1
  for (let x = 0; x < AROUND; x++)
    for (const step of [1, -1]) {
      for (let y = middle; y >= 0 && y < height; y += step) {
        const [i, from] = [y * AROUND + x, (y - step) * AROUND + x]
        if (y === middle || sure[i] > 0 || !sure[from]) continue
        for (let c = 0; c < 3; c++) look[i * 3 + c] = look[from * 3 + c]
        sure[i] = sure[from]
      }
    }
}

/** The usual colour of every row over the columns of one piece, or null when too little of it is seen. */
function rowsOf(look: Float32Array, sure: Float32Array, height: number, is: (x: number) => boolean): number[][] | null {
  const out: number[][] = []
  for (let y = 0; y < height; y++) {
    const list: number[][] = []
    for (let x = 0; x < AROUND; x++) {
      const i = y * AROUND + x
      if (is(x) && sure[i] > 0.6) list.push([look[i * 3], look[i * 3 + 1], look[i * 3 + 2]])
    }
    if (list.length < 12) {
      out.push([])
      continue
    }
    list.sort((a, b) => luminance(a[0], a[1], a[2]) - luminance(b[0], b[1], b[2]))
    // highlights and the darkest gaps say little about the material
    const part = list.slice(Math.floor(list.length * 0.25), Math.ceil(list.length * 0.65))
    out.push([0, 1, 2].map((c) => part.reduce((sum, v) => sum + v[c], 0) / part.length))
  }
  const good = out.filter((v) => v.length)
  if (good.length < height * 0.5) return null
  return out.map((v, y) => (v.length ? v : (out.slice(y).find((o) => o.length) ?? good[good.length - 1])))
}

/** Rows between two rings in the common picture. */
export const GUTTER = 4

export function drawRings(pictures: RingPicture[], rings: Ring[]): { maps: { color: Rgba; extra: Rgba; light: Rgba }; tops: number[]; height: number } {
  const height = Math.ceil(pictures.reduce((sum, p) => sum + p.height + GUTTER, 0) / 4) * 4
  const maps = { color: rgba(AROUND, height), extra: rgba(AROUND, height), light: rgba(AROUND, height) }
  const tops: number[] = []
  let from = 0
  pictures.forEach((p, k) => {
    tops.push(from)
    for (let y = 0; y < p.height + GUTTER; y++)
      for (let x = 0; x < AROUND; x++) {
        if (from + y >= height) continue
        const i = Math.min(p.height - 1, y) * AROUND + x
        const o = ((from + y) * AROUND + x) * 4
        for (let c = 0; c < 3; c++) {
          const own = clamp(p.own[i * 3 + c], 0.003, 0.9)
          maps.color.data[o + c] = Math.round(255 * linearToSrgb(own))
          maps.light.data[o + c] = lightByte(lerp(1, p.look[i * 3 + c] / own, p.sure[i]))
        }
        maps.extra.data[o] = 0
        // glass and steel shine more than leather, cord and rubber
        maps.extra.data[o + 1] = Math.round(255 * lerp(0.6, 0, rings[k].dial[x]))
        maps.extra.data[o + 2] = 255
        maps.color.data[o + 3] = maps.extra.data[o + 3] = maps.light.data[o + 3] = 255
      }
    from += p.height + GUTTER
  })
  return { maps, tops, height }
}
