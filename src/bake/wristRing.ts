/** The shape of a watch or a bracelet all around the wrist, from the part of it that the photo shows. */
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Band } from './wristFind'
import { AROUND, CELL } from './wristTube'

const rows = (metres: number) => Math.round(metres / CELL)

export interface Ring {
  /** Rows of the tube where the ring begins and ends, per column. */
  top: Float32Array
  bottom: Float32Array
  /** How far a column belongs to the case of a watch, 0 to 1. */
  dial: Float32Array
  /** 1 for columns that wear the photo. */
  shown: Uint8Array
  /** Usual height of the strap in metres. */
  tall: number
  /** Several bracelets that touch each other. */
  stack: boolean
}

/** A case is at least this tall and so much taller than its strap, and about this long around the arm, in columns. */
const CASE_TALL = rows(0.025)
const CASE_MORE = 1.2
const CASE_LONG = [30, 120]
const CASE_USUAL = 84
/** A band without a case that is taller than this is no bracelet but several of them. */
const STACK = 0.018
/** Columns in which the edge of a case rises. */
const RISE = 3

const middleOf = (list: number[], share = 0.5) => list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))]

/** The best cut through the tube at `known` columns: a mean row and the rows by which it is lower in front and beside. */
function cut(values: Float32Array, known: Uint8Array): Float32Array {
  const angle = (x: number) => (x / AROUND) * 2 * Math.PI
  const list = Array.from(known.keys()).filter((x) => known[x])
  let [a, b, c] = [middleOf(list.map((x) => values[x])), 0, 0]
  for (let round = 0; round < 12; round++) {
    // three equations; what is seen from one side says little about the slant towards the camera, so slants cost something
    const m = [[1e-6, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]
    m[1][1] = m[2][2] = list.length * 0.08
    for (const x of list) {
      const [p, q] = [Math.cos(angle(x)), Math.sin(angle(x))]
      const w = 1 / Math.max(1.5, Math.abs(values[x] - a - b * p - c * q))
      const v = [1, p, q, values[x]]
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) m[i][j] += w * v[i] * v[j]
    }
    for (let i = 0; i < 3; i++)
      for (let k = 0; k < 3; k++) {
        if (k === i) continue
        const f = m[k][i] / m[i][i]
        for (let j = i; j < 4; j++) m[k][j] -= f * m[i][j]
      }
    ;[a, b, c] = [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]]
  }
  return Float32Array.from({ length: AROUND }, (_, x) => a + b * Math.cos(angle(x)) + c * Math.sin(angle(x)))
}

/** Middle value of the known columns beside every column. */
function calm(values: Float32Array, known: Uint8Array, reach: number): Float32Array {
  return Float32Array.from(values, (_, x) => {
    const list: number[] = []
    for (let q = -reach; q <= reach; q++) if (known[(x + q + AROUND) % AROUND]) list.push(values[(x + q + AROUND) % AROUND])
    return list.length ? middleOf(list) : NaN
  })
}

/** The longest run of columns with a property, around the arm: its first column and its length. */
export function longest(is: (x: number) => boolean): { from: number; length: number } {
  let best = { from: 0, length: 0 }
  for (let x = 0; x < AROUND; x++) {
    if (!is(x) || is((x + AROUND - 1) % AROUND)) continue
    let length = 1
    while (length < AROUND && is((x + length) % AROUND)) length++
    if (length > best.length) best = { from: x, length }
  }
  return best.length || !is(0) ? best : { from: 0, length: AROUND }
}

export function ringOf({ top, bottom, known }: Band, seen: (x: number, y: number) => number): Ring | null {
  const shown = new Uint8Array(AROUND)
  for (let x = 0; x < AROUND; x++) if (known[x] && seen(x, Math.round((top[x] + bottom[x]) / 2)) > 0.8) shown[x] = 1
  const all = Array.from(shown.keys()).filter((x) => shown[x])
  if (all.length < AROUND * 0.14) return null
  const [above, under] = [calm(top, shown, 9), calm(bottom, shown, 9)]
  const height = (x: number) => under[x] - above[x]
  const strap = middleOf(all.map(height), 0.15)

  // the case of a watch: one piece that is much taller than the rest
  const dial = new Float32Array(AROUND)
  const { from, length } = longest((x) => shown[x] > 0 && height(x) > Math.max(CASE_TALL, strap * CASE_MORE))
  if (length >= CASE_LONG[0] && length <= CASE_LONG[1]) {
    // where the arm turns away the rest of the case is out of sight
    const open = (x: number, step: number) => [1, 2, 3, 4, 5, 6].some((q) => !shown[(x + q * step + 2 * AROUND) % AROUND])
    const missing = Math.max(0, CASE_USUAL - length)
    const [left, right] = [open(from, -1), open(from + length - 1, 1)]
    const [a, b] = [from - (left ? (right ? missing / 2 : missing) : 0), from + length - 1 + (right ? (left ? missing / 2 : missing) : 0)]
    const [half, centre] = [(b - a) / 2, (a + b) / 2]
    for (let x = 0; x < AROUND; x++) {
      const d = Math.abs(x - centre - Math.round((x - centre) / AROUND) * AROUND)
      dial[x] = 1 - smoothstep(half - RISE / 2, half + RISE / 2, d)
    }
  }
  const isCase = dial.some((v) => v > 0)
  const strapOnly = shown.map((v, x) => (v && dial[x] < 0.02 ? 1 : 0))
  const enough = strapOnly.reduce((sum, v) => sum + v, 0) > 24
  const tall = enough ? middleOf(all.filter((x) => strapOnly[x]).map(height)) : isCase ? strap * 0.75 : strap

  const middle = above.map((v, x) => (v + under[x]) / 2)
  const way = cut(middle, shown)
  const caseTall = isCase ? middleOf(all.filter((x) => dial[x] > 0.9).map(height), 0.6) : tall
  const out: Ring = { top: new Float32Array(AROUND), bottom: new Float32Array(AROUND), dial, shown, tall: tall * CELL, stack: !isCase && tall * CELL > STACK }
  for (let x = 0; x < AROUND; x++) {
    const usual = lerp(tall, caseTall, dial[x])
    let [m, h] = [way[x], usual]
    if (shown[x]) {
      // edges leave the way of the ring a little, and further only by mistake
      const free = out.stack ? 1 : Math.max(2.5, usual * 0.12)
      m += clamp(middle[x] - m, -free, free)
      h = out.stack ? usual : clamp(height(x), usual * 0.85, usual * 1.15)
    }
    out.top[x] = m - h / 2
    out.bottom[x] = m + h / 2
  }
  // no steps between what is seen and what is not
  for (const edge of [out.top, out.bottom]) {
    const before = edge.slice()
    for (let x = 0; x < AROUND; x++) {
      let [sum, all] = [0, 0]
      for (let q = -24; q <= 24; q++) {
        const other = (x + q + AROUND) % AROUND
        // strap and case have edges of their own
        const w = Math.exp(-(q * q) / 200) * (Math.abs(dial[other] - dial[x]) < 0.5 ? 1 : 0)
        sum += w * before[other]
        all += w
      }
      edge[x] = sum / all
    }
  }
  return out
}
