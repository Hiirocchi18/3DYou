/**
 * A shirt that is worn open over a top. A fitted body is slimmer than what hangs beside it, so on the trunk the photo shows
 * hardly any of the shirt, although it surely goes on around the back: it is cut there along the edges of what shows in it.
 * And a print cannot be continued from the few crumpled places on the sleeves, so it is taken from the largest plain piece in
 * the photo itself.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { FoundGarment } from '@/fit/garments'
import { isArm, TRUNK } from '@/fit/shell'
import type { Crop } from '@/photo/types'
import type { Back } from './back'
import { openingOf } from './coat'
import { usualGlow } from './glow'
import type { Look } from './look'
import type { Fill } from './quilt'
import type { Shot } from './shot'

/** Distance in cells over which the drawn edge is certain. */
const SURE = 7
/** Rows from the top in which bare skin belongs to the neckline, not to a gap below the arm. */
const NECK = 90
/** Rows below which there is no more collar beside the top, only skin at the armhole that the shirt covers. */
const COLLAR = 36

/** Gives the trunk to the open shirt wherever the photo does not show the top in it. Changes both. */
export function openFront({ roll, known, firm, label: seen, hint }: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'hint'>, back: Back, shirt: number, inner: number, tone: number[]): boolean {
  const { columns: W, rows: H, triangle } = roll
  if (roll.part !== TRUNK || H <= NECK) return false
  const inside = Uint8Array.from(known, (k, i) => (k && (seen[i] === inner || (seen[i] < 0 && i < NECK * W)) ? 1 : 0))
  const edges = openingOf(inside, W, H, 0)
  if (!edges) return false
  const { label } = back
  const edge = (back.edge ??= { garment: shirt, inside: new Float32Array(W * H), sure: new Float32Array(W * H) })
  // the shirt begins where the top did, or a little higher beside it
  const begun = new Uint8Array(W)
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = r * W + c
      if (triangle[i] < 0) continue
      if (label[i] >= 0 || r > COLLAR) begun[c] = 1
      const off = Math.max(edges.left[r] - c - 0.5, c + 0.5 - edges.right[r])
      edge.inside[i] = Math.min(1, Math.max(0, 0.5 + off / 4))
      edge.sure[i] = begun[c] ? smoothstep(SURE + 3, SURE, Math.abs(off)) : 0
      if (off < 0) {
        if (label[i] === shirt) {
          label[i] = begun[c] ? inner : -1
          known[i] = firm[i] = 0
        }
      } else if (label[i] === inner || (label[i] === -1 && begun[c])) {
        label[i] = shirt
        known[i] = firm[i] = 0
        if (hint) hint[i] = 0
        back.tone.set(tone, i * 3)
      }
    }
  return true
}

/** Share of a pixel of the view from which on it surely shows the shirt, and pixels of the view per step of the search. */
const WHOLE = 0.9
const COARSE = 4
/** Shortest side of a piece that can be repeated, in cells, and how much its colours (Lab) have to vary to be a print. */
const LEAST = 25
const PRINT = 9

interface Piece {
  x: number
  y: number
  width: number
  height: number
}

/** The largest rectangle of ones, with its sides at most 1 to 4. */
export function largest(yes: Uint8Array, W: number, H: number): Piece | null {
  const high = new Int32Array(W)
  let best: Piece | null = null
  let most = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) high[x] = yes[y * W + x] ? high[x] + 1 : 0
    for (let x = 0; x < W; x++) {
      let low = high[x]
      for (let to = x; to < W && low; to++) {
        low = Math.min(low, high[to])
        const width = to - x + 1
        const height = Math.min(low, width * 4)
        const area = Math.min(width, height * 4) * height
        if (area > most) [best, most] = [{ x, y: y - height + 1, width: Math.min(width, height * 4), height }, area]
      }
    }
  }
  return best
}

/** Back and forth between 0 and `size`, so that a repeated picture has no seams. */
export const mirrored = (v: number, size: number) => {
  const t = ((v % (2 * size)) + 2 * size) % (2 * size)
  return t < size ? t : 2 * size - t
}

/**
 * Lets every place of the shirt that the photo does not show point at the plain piece of its print. Returns false for cloth
 * without a print, which the quilting continues better. `cell` is the length of one cell in pixels. Changes looks, backs and fills.
 */
export function continuePrint(looks: Look[], backs: Back[], fills: Fill[], garment: FoundGarment, shirt: number, crop: Crop, shot: Shot, cell: number): boolean {
  const { width: size, data } = garment.share
  const n = Math.floor(size / COARSE)
  const yes = new Uint8Array(n * n)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let low = 1
      for (let d = 0; d < COARSE * COARSE; d++) low = Math.min(low, data[(y * COARSE + Math.floor(d / COARSE)) * size + x * COARSE + (d % COARSE)])
      yes[y * n + x] = low > WHOLE ? 1 : 0
    }
  const piece = largest(yes, n, n)
  if (!piece) return false
  // from the view to the detail image
  const [x0, y0] = shot.toPhoto(0, 0)
  const zoom = 1 / (shot.toPhoto(1, 0)[0] - x0)
  const step = ((2 * crop.half) / size) * COARSE
  const left = (crop.cx - crop.half + piece.x * step - x0) * zoom
  const top = (crop.cy - crop.half + piece.y * step - y0) * zoom
  const [wide, tall] = [piece.width * step * zoom, piece.height * step * zoom]
  if (Math.min(wide, tall) < LEAST * cell) return false
  const rgb = [0, 0, 0]
  const light = [0, 1, 2].map((k) => {
    const list: number[] = []
    for (const { known, label, lit } of looks) for (let i = 0; i < known.length; i += 3) if (known[i] && label[i] === shirt) list.push(lit[i * 3 + k])
    return list.sort((a, b) => a - b)[list.length >> 1] ?? 1
  })
  const labs: number[][] = []
  for (let y = 0.05; y < 1; y += 0.1)
    for (let x = 0.05; x < 1; x += 0.1) {
      shot.color(left + x * wide, top + y * tall, rgb)
      labs.push(linearToLab(rgb[0] / light[0], rgb[1] / light[1], rgb[2] / light[2]))
    }
  const mean = [0, 1, 2].map((k) => labs.reduce((s, l) => s + l[k], 0) / labs.length)
  const varies = Math.sqrt(labs.reduce((s, l) => s + (l[1] - mean[1]) ** 2 + (l[2] - mean[2]) ** 2, 0) / labs.length)
  if (varies < PRINT) return false
  const glow = usualGlow(looks, shirt)
  looks.forEach((look, part) => {
    if ((part !== TRUNK && !isArm(part)) || look.known.length < 2) return
    const { roll: { columns: W, triangle }, known, firm, mixed, label, own, lit, lab, soft, drawn, x, y, around, along } = look
    const { label: worn, tone } = backs[part]
    const fill = fills[part]
    for (let i = 0; i < worn.length; i++) {
      if (triangle[i] < 0 || worn[i] !== shirt || (known[i] && !mixed[i])) continue
      const [c, r] = [i % W, Math.floor(i / W)]
      x[i] = left + mirrored((c - W / 2 + part * 37) * cell, wide)
      y[i] = top + mirrored((r + part * 53) * cell, tall)
      shot.color(x[i], y[i], rgb)
      known[i] = 1
      firm[i] = mixed[i] = 0
      label[i] = shirt
      around[i] = along[i] = 0
      for (let k = 0; k < 3; k++) {
        const o = i * 3 + k
        lit[o] = light[k]
        if (drawn) drawn[o] = light[k] / Math.exp(glow[k])
        own[o] = soft[o] = tone[o] = Math.min(1, rgb[k] / light[k])
      }
      lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
      fill.c1[i] = c
      fill.r1[i] = r
      fill.share[i] = 1
      fill.flips[i] = fill.other[i] = 0
    }
  })
  return true
}
