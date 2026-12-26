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
import { piecesOf } from './borders'
import { COLLAR as RISES, shoulderRow, type Back } from './back'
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
/** Rows over which the edge follows its outermost place, and those over which it is evened out. */
const HIDDEN = 32
const EVEN = 14
/** Cells of a gap over which the shirt that the photo shows still hangs together. */
const GAP = 12

/** Rows by which the neckline of a top lies below the collar of the shirt over it, behind and beside the neck. */
const LOWER = 8
/** Columns in which the top has to be seen above that, below bare skin, to have a high collar itself. */
const HIGH = 12

/** The row at which a top without a collar begins at the back, 0 when nothing tells. */
const necklineOf = (roll: Look['roll']) => {
  const shoulder = roll.part === TRUNK ? shoulderRow(roll) : 0
  return shoulder ? Math.max(0, shoulder - RISES + LOWER) : 0
}

/** Whether the photo shows the top itself above its usual neckline: in a column there is skin and then the top. */
function highCollar({ roll: { columns: W }, known, label }: Pick<Look, 'roll' | 'known' | 'label'>, line: number, inner: number): boolean {
  let count = 0
  for (let c = 0; c < W; c++) {
    let skin = false
    for (let r = 0; r < line; r++) {
      const i = r * W + c
      if (!known[i]) continue
      if (label[i] < 0) skin = true
      else {
        if (skin && label[i] === inner) count++
        break
      }
    }
  }
  return count >= HIGH
}

/**
 * Beside the neck the photo shows the collar of an open shirt from inside, in the shade, where it looks like the top below. What
 * begins higher there than the neckline of a top belongs to the shirt, down to where that shows from outside. Changes `label`
 * and gives the number of cells.
 */
export function collarInside({ roll, known, label }: Pick<Look, 'roll' | 'known' | 'label'>, shirt: number, inner: number): number {
  const { columns: W } = roll
  const line = necklineOf(roll)
  if (!line || highCollar({ roll, known, label }, line, inner)) return 0
  let count = 0
  for (let c = 0; c < W; c++) {
    let first = 0
    while (first < line && !known[first * W + c]) first++
    if (first >= line || label[first * W + c] !== inner) continue
    let end = line
    for (let r = first; r < NECK; r++)
      if (known[r * W + c] && label[r * W + c] === shirt) {
        end = r
        break
      }
    for (let r = first; r < end; r++) {
      const i = r * W + c
      if (!known[i] || label[i] !== inner) continue
      label[i] = shirt
      count++
    }
  }
  return count
}

/** Lets a top without a high collar begin below the collar of the shirt over it where nobody sees it. Changes `label`. */
export function belowCollar(look: Pick<Look, 'roll' | 'known' | 'label'>, { label }: Pick<Back, 'label'>, inner: number): void {
  const line = necklineOf(look.roll)
  if (!line || highCollar(look, line, inner)) return
  for (let i = 0; i < line * look.roll.columns; i++) if (label[i] === inner && !look.known[i]) label[i] = -1
}

/** Gives the trunk to the open shirt wherever the photo does not show the top in it. Changes both. */
export function openFront({ roll, known, firm, label: seen, hint }: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'hint'>, back: Back, shirt: number, inner: number, tone: number[]): boolean {
  const { columns: W, rows: H, triangle } = roll
  if (roll.part !== TRUNK || H <= NECK) return false
  const inside = Uint8Array.from(known, (k, i) => (k && (seen[i] === inner || (seen[i] < 0 && i < NECK * W)) ? 1 : 0))
  const edges = openingOf(inside, W, H, 0)
  if (!edges) return false
  // where hair, a hand or an armhole hides a piece of the top, the shirt does not jump in to the middle of the chest
  for (const [list, outer, way] of [[edges.left, Math.min, 1], [edges.right, Math.max, -1]] as const) {
    const wide = list.map((_, r) => list.subarray(Math.max(0, r - HIDDEN), r + HIDDEN + 1).reduce((a, b) => outer(a, b)))
    // but where the photo shows the shirt itself further in, that is its edge
    for (let r = 0; r < H; r++) {
      let last = Math.round(wide[r])
      for (let c = way > 0 ? last : last - 1; (W / 2 - c) * way > 0 && (c - last) * way < GAP; c += way) {
        const i = r * W + c
        if (inside[i]) break
        if (known[i] && seen[i] === shirt) wide[r] = last = way > 0 ? c + 1 : c
      }
    }
    list.set(wide.map((_, r) => {
      const near = wide.subarray(Math.max(0, r - EVEN), r + EVEN + 1)
      return near.reduce((a, b) => a + b, 0) / near.length
    }))
  }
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
/** Places that a dot covers at most. */
const SPOT = 9
/** Difference in hue (a and b of Lab) that no light makes. */
const TINGED = 9
/** Places along each side of the piece at which its light is measured. */
const GRID = 7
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

/** Takes places out that are dark or have another hue over more than a dot, such as the strap of a bag and strands of hair. */
function withoutStraps(yes: Uint8Array, n: number, size: number, data: ArrayLike<number>, crop: Crop, shot: Shot): void {
  const [x0, y0] = shot.toPhoto(0, 0)
  const zoom = 1 / (shot.toPhoto(1, 0)[0] - x0)
  const [step, rgb] = [((2 * crop.half) / size) * COARSE, [0, 0, 0]]
  const level = new Float32Array(n * n)
  const hue = new Float32Array(n * n * 2)
  const all: number[] = []
  for (let i = 0; i < n * n; i++) {
    if (data[Math.floor(i / n) * COARSE * size + (i % n) * COARSE] <= WHOLE) continue
    shot.color((crop.cx - crop.half + ((i % n) + 0.5) * step - x0) * zoom, (crop.cy - crop.half + (Math.floor(i / n) + 0.5) * step - y0) * zoom, rgb)
    const [light, a, b] = linearToLab(rgb[0], rgb[1], rgb[2])
    level[i] = light
    hue.set([a, b], i * 2)
    all.push(i)
  }
  const middle = (value: (i: number) => number) => all.map(value).sort((a, b) => a - b)[all.length >> 1] ?? 0
  const [usual, a, b] = [middle((i) => level[i]), middle((i) => hue[i * 2]), middle((i) => hue[i * 2 + 1])]
  const dark = Uint8Array.from(level, (v, i) => (v && (v < usual - 25 || Math.hypot(hue[i * 2] - a, hue[i * 2 + 1] - b) > TINGED) ? 1 : 0))
  for (const { cells } of piecesOf(dark, new Int8Array(dark.length), n, n).areas) if (cells.length > SPOT) for (const i of cells) for (const j of [i, i - 1, i + 1, i - n, i + n]) if (j >= 0 && j < n * n) yes[j] = 0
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
export function continuePrint(looks: Look[], backs: Back[], fills: Fill[], garment: FoundGarment, shirt: number, crop: Crop, shot: Shot, cell: number, dotted = false): boolean {
  const { width: size, data } = garment.share
  const n = Math.floor(size / COARSE)
  const yes = new Uint8Array(n * n)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let low = 1
      for (let d = 0; d < COARSE * COARSE; d++) low = Math.min(low, data[(y * COARSE + Math.floor(d / COARSE)) * size + x * COARSE + (d % COARSE)])
      yes[y * n + x] = low > WHOLE ? 1 : 0
    }
  if (dotted) withoutStraps(yes, n, size, data, crop, shot)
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
  if (varies < PRINT && !dotted) return false
  const glow = usualGlow(looks, shirt)
  const even = dotted ? lightIn(looks, shirt, shot, left, top, wide, tall) : null
  looks.forEach((look, part) => {
    if ((part !== TRUNK && !isArm(part)) || look.known.length < 2) return
    const { roll: { columns: W, triangle }, known, firm, mixed, label, own, lit, lab, soft, drawn, x, y, around, along } = look
    const { label: worn, tone } = backs[part]
    const fill = fills[part]
    for (let i = 0; i < worn.length; i++) {
      if (triangle[i] < 0 || worn[i] !== shirt || (known[i] && !mixed[i] && (dotted || firm[i]))) continue
      const [c, r] = [i % W, Math.floor(i / W)]
      x[i] = left + mirrored((c - W / 2 + part * 37) * cell, wide)
      y[i] = top + mirrored((r + part * 53) * cell, tall)
      shot.color(x[i], y[i], rgb)
      known[i] = 1
      firm[i] = mixed[i] = 0
      label[i] = shirt
      around[i] = along[i] = 0
      even?.((x[i] - left) / wide, (y[i] - top) / tall, light)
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

/** The light within a piece of the photo, measured by the cloth between its dots. The result writes it for a place from 0 to 1 into `out`. */
function lightIn(looks: Look[], garment: number, shot: Shot, left: number, top: number, wide: number, tall: number): (u: number, v: number, out: number[]) => void {
  const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1] ?? 1
  const cloth = [0, 1, 2].map((k) => middle(looks.flatMap(({ known, label, own, marks }) => Array.from(known.keys()).filter((i) => i % 3 === 0 && known[i] && label[i] === garment && !marks?.[i]).map((i) => own[i * 3 + k]))))
  const grid = new Float32Array(GRID * GRID * 3)
  const rgb = [0, 0, 0]
  for (let n = 0; n < GRID * GRID; n++) {
    const found: number[][] = [[], [], []]
    for (let q = 0; q < 144; q++) {
      const [u, v] = [((n % GRID) + ((q % 12) - 5.5) / 8) / (GRID - 1), (Math.floor(n / GRID) + (Math.floor(q / 12) - 5.5) / 8) / (GRID - 1)]
      if (u < 0 || u > 1 || v < 0 || v > 1) continue
      shot.color(left + u * wide, top + v * tall, rgb)
      found.forEach((list, k) => list.push(rgb[k]))
    }
    found.forEach((list, k) => (grid[n * 3 + k] = Math.max(0.02, middle(list) / Math.max(0.01, cloth[k]))))
  }
  return (u, v, out) => {
    const [x, y] = [u, v].map((t) => Math.min(GRID - 1.001, Math.max(0, t * (GRID - 1))))
    const [c, r] = [Math.floor(x), Math.floor(y)]
    const at = (dc: number, dr: number, k: number) => grid[((r + dr) * GRID + c + dc) * 3 + k]
    for (let k = 0; k < 3; k++) out[k] = (at(0, 0, k) * (1 - x + c) + at(1, 0, k) * (x - c)) * (1 - y + r) + (at(0, 1, k) * (1 - x + c) + at(1, 1, k) * (x - c)) * (y - r)
  }
}
