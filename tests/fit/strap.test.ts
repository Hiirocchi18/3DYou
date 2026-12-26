import { describe, expect, it } from 'vitest'
import { plane } from '@/core/image'
import { backpackStraps } from '@/fit/strap'
import { carriedThings } from '@/fit/worn'
import type { ClassMap } from '@/photo/types'

/** A black bag beside black trousers: 400 pixels per metre, the body from column 60 to 159, a pale jumper with black dots above row 120. */
describe('a black bag beside black trousers', () => {
  const n = 220
  const at = (value: (x: number, y: number) => number) => ({ ...plane(n, n), data: Float32Array.from({ length: n * n }, (_, i) => value(i % n, Math.floor(i / n))) })
  const bag = (x: number, y: number) => x >= 150 && x < 185 && y >= 125 && y < 175
  const body = (x: number) => x >= 60 && x < 160
  const strap = (x: number, y: number) => y < 125 && Math.abs(x - (148 - (125 - y) * 0.1)) < 3
  const hand = (x: number, y: number) => y >= 95 && y < 110 && x > 120
  const run = (hangs: boolean) => {
    const pixel = (x: number, y: number) => (bag(x, y) ? [22, 22, 28] : hand(x, y) ? [220, 170, 150] : (hangs && strap(x, y)) || (y < 120 && x % 20 < 5 && y % 20 < 5) ? [26, 24, 30] : y < 120 ? [200, 190, 185] : [20, 20, 26])
    const zero = at(() => 0)
    const skin = at((x, y) => (hand(x, y) ? 1 : 0))
    const other = at((x, y) => (bag(x, y) ? 0.6 : 0))
    const clothes = at((x, y) => (body(x) && !hand(x, y) && !bag(x, y) ? 1 : bag(x, y) ? 0.3 : 0))
    const classes: ClassMap = { background: zero, hair: zero, bodySkin: skin, faceSkin: zero, clothes, other }
    const image = { width: n, height: n, data: Uint8ClampedArray.from({ length: n * n * 4 }, (_, o) => pixel((o >> 2) % n, Math.floor((o >> 2) / n))[o % 4] ?? 255) }
    const inside = Uint8Array.from({ length: n * n }, (_, i) => (body(i % n) ? 1 : 0))
    const high = Float32Array.from({ length: n * n }, (_, i) => (body(i % n) ? 1.4 - Math.floor(i / n) / 400 : -1))
    return carriedThings({ size: n, classes, image } as never, { mask: at((x, y) => (body(x) || bag(x, y) ? 1 : 0)), crotch: 0.8, shoulder: 1.4 }, inside, high, 400)
  }

  it('is no cloth, and neither is its strap up to the shoulder', () => {
    const out = run(true)!
    expect(out).not.toBeNull()
    expect(out[150 * n + 170]).toBe(1)
    for (const y of [20, 60, 90, 115]) expect(out[y * n + Math.round(148 - (125 - y) * 0.1)]).toBe(1)
    // dots and trousers stay
    expect(out[62 * n + 82]).toBe(0)
    expect(out[170 * n + 100]).toBe(0)
  })

  it('has no strap where only dots are', () => {
    const out = run(false)!
    let marked = 0
    for (let i = 0; i < 110 * n; i++) marked += out[i]
    expect(marked).toBe(0)
  })
})

/** A grey strap over an olive coat, whose right half lies in the shade: 1000 pixels per metre, the arm begins at column 180. */
describe.each([['the strap of a backpack', 34, true], ['a narrow seam', 6, false], ['a panel of the coat', 110, false]])('%s', (_, wide, found) => {
  const [n, from] = [360, 160]
  const strap = (x: number) => x >= from && x < from + wide
  const pixel = (x: number, y: number) => (strap(x) ? [84, 86, 104] : x < 180 ? [104, 95, 78] : [74, 67, 54]).map((v) => v + ((y * 7 + x * 3) % 5))
  const full = (value: number) => ({ ...plane(n, n), data: new Float32Array(n * n).fill(value) })
  const image = { width: n, height: n, data: Uint8ClampedArray.from({ length: n * n * 4 }, (_, o) => pixel((o >> 2) % n, Math.floor((o >> 2) / n))[o % 4] ?? 255) }
  const side = Uint8Array.from({ length: n * n }, (_, i) => (i % n < 180 ? 1 : 2))
  const out = new Set(backpackStraps({ size: n, image, classes: { clothes: full(1), bodySkin: full(0), hair: full(0) } } as never, side, (i) => Math.floor(i / n) / 1000, 1000))

  it(found ? 'is no cloth' : 'stays', () => {
    expect(out.has(150 * n + from + (wide >> 1))).toBe(found)
    expect(out.has(150 * n + 100)).toBe(false)
    expect(out.has(150 * n + 300)).toBe(false)
  })
})
