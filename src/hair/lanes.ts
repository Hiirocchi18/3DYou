/**
 * Spreads the hair on the back. The photo does not show it, and strands that all come from the sides or the crown leave bare
 * lanes between them.
 */
import { clamp, smoothstep } from '@/core/linalg'
import { POINTS } from './strands'

/** Metres between heights, and from side to side. */
const HIGH = 0.015
const WIDE = 0.005
const COLUMNS = 128
/** Columns over which the hair is spread, and the most metres that a strand gives way. */
const REACH = 6
const MOST = 0.035

/** Rows of numbers blurred along the row and from row to row. */
function blur(rows: Float32Array, high: number, along: number, across: number): Float32Array {
  const pass = (from: Float32Array, reach: number, count: number, other: number, at: (i: number, j: number) => number) => {
    const out = new Float32Array(from.length)
    const last = 3 * reach
    for (let j = 0; j < other; j++)
      for (let i = 0; i < count; i++) {
        let sum = 0
        let all = 0
        for (let k = -last; k <= last; k++) {
          if (i + k < 0 || i + k >= count) continue
          const w = Math.exp((-0.5 * k * k) / (reach * reach))
          sum += w * from[at(i + k, j)]
          all += w
        }
        out[at(i, j)] = sum / all
      }
    return out
  }
  const first = pass(rows, along, COLUMNS, high, (i, j) => j * COLUMNS + i)
  return pass(first, across, high, COLUMNS, (i, j) => i * COLUMNS + j)
}

/**
 * Moves strands at rest sideways into the gaps between them. Only points before `ridge` in depth and below `top` count, and only
 * those move that `free` allows, because others are where the photo has them.
 */
export function closeLanes(rest: Float32Array, top: number, ridge: number, free: (point: number) => boolean): void {
  let low = top
  for (let i = 1; i < rest.length; i += 3) low = Math.min(low, rest[i])
  const high = Math.ceil((top - low) / HIGH) + 1
  if (high < 4) return
  const column = (x: number) => clamp(x / WIDE + COLUMNS / 2, 0, COLUMNS - 1.001)
  const amount = new Float32Array(high * COLUMNS)
  for (let a = 0; a < rest.length; a += 3) {
    if (rest[a + 1] > top || rest[a + 2] > ridge) continue
    amount[Math.round((top - rest[a + 1]) / HIGH) * COLUMNS + Math.round(column(rest[a]))]++
  }
  // what hangs at one height should be as dense as its surroundings
  const even = blur(amount, high, REACH, 2)
  const steady = blur(amount, high, 1, 2)
  const shift = new Float32Array(high * COLUMNS)
  const [now, goal] = [new Float32Array(COLUMNS + 1), new Float32Array(COLUMNS + 1)]
  for (let row = 0; row < high; row++) {
    // the outline of the hair is in the photo, so nothing goes beyond it
    let most = 0
    for (let c = 0; c < COLUMNS; c++) most = Math.max(most, even[row * COLUMNS + c])
    let [from, to] = [0, COLUMNS - 1]
    while (from < to && steady[row * COLUMNS + from] < most * 0.2) from++
    while (to > from && steady[row * COLUMNS + to] < most * 0.2) to--
    for (let c = 0; c < COLUMNS; c++) {
      const inside = c >= from && c <= to
      now[c + 1] = now[c] + (inside ? steady[row * COLUMNS + c] : 0)
      goal[c + 1] = goal[c] + (inside ? even[row * COLUMNS + c] : 0)
    }
    const [all, wanted] = [now[COLUMNS], goal[COLUMNS]]
    if (all < 1 || wanted < 1) continue
    let k = 0
    for (let c = from; c <= to; c++) {
      const share = ((now[c] + now[c + 1]) / 2 / all) * wanted
      while (k < COLUMNS - 1 && goal[k + 1] < share) k++
      const to = k + (share - goal[k]) / Math.max(1e-6, goal[k + 1] - goal[k])
      shift[row * COLUMNS + c] = clamp((to - c - 0.5) * WIDE, -MOST, MOST)
    }
  }
  const smooth = blur(shift, high, 1, 3)
  const move = new Float32Array(POINTS)
  for (let o = 0; o < rest.length; o += POINTS * 3) {
    let any = false
    for (let i = 0; i < POINTS; i++) {
      const a = o + i * 3
      move[i] = 0
      const down = (top - rest[a + 1]) / HIGH
      if (down < 0 || rest[a + 2] > ridge || !free(a)) continue
      const [row, c] = [Math.min(high - 2, down | 0), column(rest[a])]
      const [t, u, b] = [clamp(down - row, 0, 1), c - (c | 0), row * COLUMNS + (c | 0)]
      const upper = smooth[b] + (smooth[b + 1] - smooth[b]) * u
      const lower = smooth[b + COLUMNS] + (smooth[b + COLUMNS + 1] - smooth[b + COLUMNS]) * u
      move[i] = (upper + (lower - upper) * t) * smoothstep(0, 0.08, down * HIGH) * smoothstep(0, 0.03, ridge - rest[a + 2])
      any = true
    }
    if (!any) continue
    for (let round = 0; round < 3; round++) for (let i = 1; i < POINTS; i++) move[i] = (move[i - 1] + 2 * move[i] + move[Math.min(POINTS - 1, i + 1)]) / 4
    for (let i = 1; i < POINTS; i++) rest[o + i * 3] += move[i]
  }
}
