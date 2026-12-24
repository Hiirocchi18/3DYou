import { describe, expect, it } from 'vitest'
import type { Back } from '@/bake/back'
import { withoutMarks, withoutShirt } from '@/bake/back'
import { borrow } from '@/bake/cuts'
import type { Look } from '@/bake/look'
import { emptyFill } from '@/bake/quilt'
import { straps } from '@/bake/straps'
import { LEG_L, TRUNK } from '@/fit/shell'

const end = (v: number, label = 0) => ({ label, near: [v, v, v], wide: [v, v, v] })

describe('tones that run around the back', () => {
  it('an arm in front does not bring the shirt below the jacket to the back', () => {
    const ends = Array.from({ length: 120 }, (_, r) => end(r > 50 && r < 70 ? 0.8 : 0.1))
    withoutShirt(ends, ends.map(() => end(0.8)))
    expect(ends[60].wide[0]).toBeCloseTo(0.1, 2)
  })

  it('a band that both sides show stays, a badge at one side does not', () => {
    const side = () => Array.from({ length: 120 }, (_, r) => end(r > 90 && r < 102 ? 0.8 : 0.1))
    const [a, b] = [side(), side()]
    for (let r = 20; r < 32; r++) a[r] = end(0.8)
    withoutMarks([a, b])
    expect(a[25].near[0]).toBeCloseTo(0.1, 2)
    expect(a[95].near[0]).toBeCloseTo(0.8, 2)
  })
})

describe('nothing is missing', () => {
  it('a garment that a roll barely shows takes its cloth from the one that shows it', () => {
    const [W, H] = [40, 30]
    const roll = (part: number) => ({ part, columns: W, rows: H, triangle: new Int32Array(W * H) })
    const known = [new Uint8Array(W * H), new Uint8Array(W * H).fill(1)]
    const looks = [TRUNK, LEG_L].map((part, k) => ({ roll: roll(part), known: known[k] })) as unknown as Look[]
    const backs: Back[] = [
      { label: Int8Array.from({ length: W * H }, (_, i) => (i < W * 25 ? 0 : 1)), tone: new Float32Array(W * H * 3) },
      { label: new Int8Array(W * H).fill(1), tone: new Float32Array(W * H * 3).fill(0.2) },
    ]
    const fills = [emptyFill(W * H), emptyFill(W * H)]
    fills[1].share.fill(1)
    borrow(looks, backs, fills)
    const i = 28 * W + 3
    expect(fills[0].share[i]).toBe(1)
    expect(fills[0].other[i]).toBe(2)
    expect(backs[0].tone[i * 3]).toBeCloseTo(0.2, 3)
    expect(fills[0].share[3 * W]).toBe(-1)
  })
})

describe('straps', () => {
  it('run over the shoulder at an even distance from the neck', () => {
    const behind = shoulders(true)
    expect(behind(28).length).toBeGreaterThan(4)
    expect(behind(28).length).toBeLessThan(12)
    expect(Math.abs(behind(28)[3] - 20)).toBeLessThan(6)
    // further down it is a whole back
    expect(behind(150).length).toBe(40)
  })

  it('are not made up where hair hides one shoulder and the other one is bare', () => {
    expect(shoulders(false)(12).length).toBe(0)
  })

  /** Columns with cloth at the left half of the back per row, for a top whose straps show, or without any. */
  function shoulders(worn: boolean): (row: number) => number[] {
    // a flat shoulder: the front is the middle half of the roll, and the ridge lies in the first row
    const [W, H] = [160, 200]
    const triangle = new Int32Array(W * H)
    for (let r = 60; r < 100; r++) for (let c = 0; c < W; c++) if (Math.abs(c - 40) < 4 || Math.abs(c - 120) < 4) triangle[r * W + c] = -1
    const front = (c: number) => c >= 40 && c < 120
    // the distance from the middle of the body grows towards the armholes on both sides of it
    const aside = Float32Array.from(triangle, (_, i) => 0.2 * (front(i % W) ? Math.abs((i % W) + 0.5 - 80) / 40 : Math.min(i % W, W - (i % W)) / 40))
    const strap = (i: number) => Math.abs(aside[i] - 0.1) < 0.015
    const known = Uint8Array.from(triangle, (t, i) => (t >= 0 && front(i % W) ? 1 : 0))
    const label = Int8Array.from(triangle, (t, i) => (t < 0 ? -2 : (i / W) | 0) < 0 ? -2 : front(i % W) ? (i >= W * 110 || (worn && i >= W * 20 && strap(i)) ? 0 : -1) : i >= W * 30 ? 0 : -1)
    if (!worn) for (let r = 0; r < 110; r++) known.fill(0, r * W + 95, r * W + 120)
    const look = { roll: { part: TRUNK, columns: W, rows: H, triangle }, known, firm: known.slice(), own: new Float32Array(W * H * 3).fill(0.6) } as unknown as Look
    const back = { label, tone: new Float32Array(W * H * 3) }
    straps(look, back, [[0.6, 0.6, 0.6]], aside, new Float32Array(W * H).fill(1.4), [true, true])
    return (r) => Array.from({ length: 40 }, (_, c) => c).filter((c) => label[r * W + c] === 0)
  }
})
