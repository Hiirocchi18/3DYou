/**
 * Single hairs over throat, collar and shoulders. The photo shows shade there that looks like hair, and what is led through it
 * ends up alone: dark lines like wire on skin and light cloth. Hair that long lies in locks, so a strand ends where no others
 * go with it for a few centimetres, and one that is mostly alone is left out.
 */
import { percentile } from '@/core/image'
import { POINTS, shorten } from './strands'

/** Metres of a cell. */
const CELL = 0.006
/** Visits of strands to a cell and the cells around it that make a lock, at least and as a share of what is usual in this hair. */
const LOCK = 40
const USUAL = 0.12
/** Share of its low part that a strand may be alone before it goes, and the shortest that is kept of one, as a share. */
const ALONE = 0.45
const LEAST = 0.35
/** Metres that a strand may cross alone from one lock to another. */
const CROSSING = 0.03

/** Shortens strands at rest in place and returns those of `kept` that stay. Points count between `bottom` and `top` and before `back`. */
export function dropWisps(positions: Float32Array, kept: readonly number[], top: number, back: number, bottom = -Infinity): number[] {
  const cells = new Map<number, number>()
  const last = new Map<number, number>()
  const spot = new Float32Array(3)
  const at = (p: Float32Array, o: number, i = 0, j = 0, k = 0) => (Math.floor(p[o] / CELL) + i + 512) * 4194304 + (Math.floor(p[o + 1] / CELL) + j + 512) * 2048 + Math.floor(p[o + 2] / CELL) + k + 512
  const low = (o: number) => positions[o + 1] < top && positions[o + 1] > bottom && positions[o + 2] > back
  for (const s of kept)
    for (let i = 1; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      if (!low(o)) continue
      // points of long hair are further apart than cells are wide
      const steps = Math.ceil(Math.hypot(positions[o] - positions[o - 3], positions[o + 1] - positions[o - 2], positions[o + 2] - positions[o - 1]) / CELL) || 1
      for (let e = 0; e < steps; e++) {
        for (let c = 0; c < 3; c++) spot[c] = positions[o + c] + ((positions[o + c - 3] - positions[o + c]) * e) / steps
        const cell = at(spot, 0)
        if (last.get(cell) === s) continue
        last.set(cell, s)
        cells.set(cell, (cells.get(cell) ?? 0) + 1)
      }
    }
  const others = (o: number): number => {
    let sum = 0
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) sum += cells.get(at(positions, o, i, j, k)) ?? 0
    return sum
  }
  const usual: number[] = []
  for (let k = 0; k < kept.length; k += 1 + Math.floor(kept.length / 2000))
    for (let i = 2; i < POINTS; i += 5) if (low((kept[k] * POINTS + i) * 3)) usual.push(others((kept[k] * POINTS + i) * 3))
  const lock = usual.length ? Math.max(LOCK, USUAL * percentile(usual, 0.5)) : LOCK
  return kept.filter((s) => {
    let [there, alone, first, way] = [0, 0, 0, 0]
    for (let i = 1; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      if (!low(o)) continue
      there++
      const near = others(o)
      // hair that comes to a lock later has crossed the throat until then
      if (near >= lock) {
        if (way < CROSSING) first = way = 0
      } else {
        alone++
        if (way < CROSSING) first ||= i
        way += Math.hypot(positions[o] - positions[o - 3], positions[o + 1] - positions[o - 2], positions[o + 2] - positions[o - 1])
      }
    }
    if (!alone) return true
    if (alone > there * ALONE || (first && first / (POINTS - 1) < LEAST)) return false
    // from here to its end nothing goes with it
    if (first) shorten(positions, POINTS, first / (POINTS - 1), s * POINTS * 3)
    return true
  })
}
