/**
 * Smooth edges for the straps of tops without sleeves. On top of the shoulder one row of the roll is centimetres long, so a
 * border that runs along cells comes out as a staircase. A distance in metres from the line of the strap does not.
 */
import { smoothstep } from '@/core/linalg'
import type { Back } from './back'
import type { Look } from './look'
import { CELL } from './unroll'

/** Rows below its end in which a strap is read, and the fewest of them that tell where it runs. */
const LEAD = 28
const FEW = 4
/** Rows below which the neck lies no more. */
const ABOVE = 21
/** Rows by which hair or an arm may shorten a strap that is still read from the photo, and the share of the line that has to lie on the strap. */
const HIDDEN = 12
const MET = 0.8
/** Least and greatest width of a strap on the shoulder in metres. */
const WIDTH = [0.026, 0.045]
/** Rows over which the drawn edge turns into the one of the photo, and metres on both sides of it over which it is soft. */
const TURN = 20
const SOFT = 0.018
/** Rows over which a back is cut out at the neck and over which it widens below its straps, as they were drawn, and by how many metres. */
const CUT = 28
const WIDEN = 50
const WIDER = 0.09

type Line = [row: number, middle: number, width: number]

/** Fills `edge` of the back once the straps are there. `aside` is the distance of every cell from the middle of the body, in metres. */
export function strapEdges({ roll: { columns: W, rows: H, triangle }, known }: Pick<Look, 'roll' | 'known'>, back: Pick<Back, 'label' | 'edge'>, aside: Float32Array, bare: boolean[]): void {
  const { label } = back
  const front = (c: number) => Math.abs(c + 0.5 - W / 2) < W / 4
  for (const side of [0, 1]) {
    // the left arm of the person is on the right half
    if (!bare[1 - side]) continue
    const [from, to] = [side * (W >> 1), (side + 1) * (W >> 1)]
    const [garment, seen, drawn] = read(from, to)
    // what begins beside the armhole and not above it is a top without straps
    if (garment < 0 || drawn.length < FEW || drawn[0][0] > armhole(from, to)) continue
    // an arm in front leaves only what lies far below the shoulder, which is no strap
    const lines = seen.length >= FEW && seen[0][0] < drawn[0][0] + HIDDEN ? seen : drawn
    const widths = lines.map((l) => l[2]).sort((a, b) => a - b)
    const half = Math.min(WIDTH[1], Math.max(WIDTH[0], widths[widths.length >> 1])) / 2
    const thin = lines.filter((l) => l[2] < 3 * half)
    if (thin.length < FEW) continue
    const [r0, m0] = [0, 1].map((k) => thin.reduce((sum, l) => sum + l[k], 0) / thin.length)
    const slope = thin.reduce((sum, l) => sum + (l[0] - r0) * (l[1] - m0), 0) / thin.reduce((sum, l) => sum + (l[0] - r0) ** 2, 1e-6)
    const [row, last] = [thin[0][0], thin[thin.length - 1][0]]
    const middle = (r: number) => m0 + slope * (Math.min(last, Math.max(row, r)) - r0)
    // a line that does not run where the strap lies would cut it
    let [strap, met] = [0, 0]
    for (let i = row * W; i < (row + LEAD / 2) * W; i++) {
      if (i % W < from || i % W >= to || !front(i % W) || triangle[i] < 0 || Math.abs(aside[i] - middle(Math.floor(i / W))) > half) continue
      strap++
      if (label[i] === garment) met++
    }
    if (met < MET * strap) continue
    let nape = H
    for (let r = 0; r < H >> 1 && nape === H; r++) for (let c = from; c < to; c++) if (!front(c) && label[r * W + c] === garment && Math.abs(aside[r * W + c] - middle(r)) < half) nape = r
    const inner = Math.max(0.02, middle(0) - half)
    const top = Math.min(row, nape)
    const edge = (back.edge ??= { garment, inside: new Float32Array(W * H), sure: new Float32Array(W * H) })
    if (edge.garment !== garment) continue
    for (let i = 0; i < W * (H >> 1); i++) {
      const [r, c] = [Math.floor(i / W), i % W]
      if (c < from || c >= to || triangle[i] < 0) continue
      const off = aside[i] - middle(r)
      const across = half - Math.abs(off)
      if (front(c)) {
        edge.inside[i] = soft(across)
        edge.sure[i] = smoothstep(last + 1, last + 1 - TURN, r)
        continue
      }
      const low = nape + CUT * (1 - Math.min(1, aside[i] / inner) ** 3)
      const wide = half + WIDER * Math.min(1, Math.max(0, r - top) / WIDEN) ** 2
      edge.inside[i] = soft(Math.max(across, Math.min((r - low) * CELL, wide - off)))
      edge.sure[i] = smoothstep(Math.max(row, nape) + 2 * TURN, Math.max(row, nape), r)
    }
  }

  /** First row in which the arm leaves the trunk, or the last one that is looked at. */
  function armhole(from: number, to: number): number {
    for (let r = ABOVE; r < H >> 1; r++) for (let c = from; c < to; c++) if (triangle[r * W + c] < 0 && triangle[(r - 1) * W + c] >= 0) return r
    return H >> 1
  }

  /** The garment on the shoulder, and where it runs per row: as far as the photo shows it, and as it was drawn. */
  function read(from: number, to: number): [garment: number, seen: Line[], drawn: Line[]] {
    const lists: [Line[], Line[]] = [[], []]
    let garment = -1
    for (let r = 0; r < H >> 1; r++) {
      const across: [number[], number[]] = [[], []]
      for (let c = from; c < to; c++) {
        const i = r * W + c
        if (label[i] < 0 || !front(c)) continue
        if (garment < 0) garment = label[i]
        if (label[i] !== garment) continue
        across[1].push(aside[i])
        if (known[i]) across[0].push(aside[i])
      }
      across.forEach((list, n) => {
        if (list.length < 3 || (lists[n].length && r > lists[n][0][0] + LEAD)) return
        const [a, b] = [Math.min(...list), Math.max(...list)]
        lists[n].push([r, (a + b) / 2, b - a])
      })
    }
    return [garment, ...lists]
  }
}

const soft = (deep: number) => Math.min(1, Math.max(0, 0.5 + deep / (2 * SOFT)))
