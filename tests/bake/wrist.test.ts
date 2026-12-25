import { describe, expect, it } from 'vitest'
import { findBands, strangeness, type Shown } from '@/bake/wristFind'
import { ringPicture } from '@/bake/wristPaint'
import { ringOf } from '@/bake/wristRing'
import { AROUND, ROWS } from '@/bake/wristTube'

const SKIN = [0.42, 0.25, 0.17]
const BLACK = [0.02, 0.02, 0.022]

/** A bare arm of which a little less than half is seen. `paint` puts something else on it. */
function arm(paint: (x: number, y: number) => { color: number[]; skin: number; other?: number } | null): Shown {
  const n = AROUND * ROWS
  const shown: Shown = { colors: new Float32Array(n * 3), seen: new Float32Array(n), skin: new Float32Array(n), things: new Float32Array(n), other: new Float32Array(n) }
  for (let y = 0; y < ROWS; y++)
    for (let x = 100; x < 270; x++) {
      const i = y * AROUND + x
      const other = paint(x, y)
      const light = 0.8 + 0.2 * Math.cos((x - 185) / 60)
      shown.colors.set((other?.color ?? SKIN).map((v) => v * light), i * 3)
      shown.seen[i] = 1
      shown.skin[i] = other?.skin ?? 1
      shown.things[i] = 1 - shown.skin[i]
      shown.other[i] = other?.other ?? 0
    }
  return shown
}
const bandsOf = (shown: Shown) => findBands(shown, strangeness(shown))
const seenAt = (shown: Shown) => (x: number, y: number) => shown.seen[y * AROUND + x]

describe('watches and bracelets', () => {
  it('finds nothing on a bare arm, in a shadow or below a sleeve', () => {
    expect(bandsOf(arm(() => null))).toHaveLength(0)
    expect(bandsOf(arm((_, y) => (y > 200 && y < 230 ? { color: SKIN.map((v) => v * 0.55), skin: 1 } : null)))).toHaveLength(0)
    expect(bandsOf(arm((_, y) => (y < 220 ? { color: BLACK, skin: 0 } : null)))).toHaveLength(0)
  })

  it('tells beads that touch a sleeve from a cuff', () => {
    const below = (other: number) => arm((_, y) => (y < 200 ? { color: [0.5, 0.42, 0.3], skin: 0 } : y < 222 ? { color: BLACK, skin: 0.2, other } : null))
    expect(bandsOf(below(0.45))).toHaveLength(1)
    expect(bandsOf(below(0))).toHaveLength(0)
  })

  it('finds nothing in a spot that does not go around', () => {
    expect(bandsOf(arm((x, y) => (y > 200 && y < 230 && x > 150 && x < 210 ? { color: BLACK, skin: 0 } : null)))).toHaveLength(0)
  })

  it('finds a strap that hangs aslant, with its edges', () => {
    const top = (x: number) => 210 + 14 * Math.cos((x / AROUND) * 2 * Math.PI)
    const shown = arm((x, y) => (y >= top(x) && y < top(x) + 30 ? { color: BLACK, skin: 0 } : null))
    const bands = bandsOf(shown)
    expect(bands).toHaveLength(1)
    const ring = ringOf(bands[0], seenAt(shown))!
    for (const x of [120, 185, 250]) {
      expect(Math.abs(ring.top[x] - top(x))).toBeLessThan(4)
      expect(Math.abs(ring.bottom[x] - top(x) - 30)).toBeLessThan(4)
    }
    // on the hidden side it goes on, as high as in front
    for (const x of [0, 40, 330]) expect(ring.bottom[x] - ring.top[x]).toBeCloseTo(30, -1)
    expect(Math.max(...ring.dial)).toBe(0)
  })

  it('tells the case of a watch from its strap and keeps their colours all around', () => {
    const tall = (x: number) => (x > 140 && x < 215 ? 72 : 40)
    const shown = arm((x, y) => (Math.abs(y - 230) < tall(x) / 2 ? { color: x > 140 && x < 215 ? [0.5, 0.5, 0.52] : BLACK, skin: 0.1 } : null))
    const bands = bandsOf(shown)
    const ring = ringOf(bands[0], seenAt(shown))!
    expect(ring.dial[178]).toBe(1)
    expect(ring.dial[20]).toBe(0)
    const { own, height } = ringPicture(ring, shown, strangeness(shown))
    const at = (x: number) => own[((height >> 1) * AROUND + x) * 3]
    expect(at(178)).toBeGreaterThan(0.3)
    expect(at(20)).toBeLessThan(0.06)
  })
})
