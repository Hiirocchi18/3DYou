import { describe, expect, it } from 'vitest'
import { largest, mirrored, openFront } from '@/bake/openShirt'
import { openShirt } from '@/fit/garments'
import { TRUNK } from '@/fit/shell'

describe('a shirt worn open over a top', () => {
  const size = 80
  /** Arms at both sides, a trunk between them, and which of two colours every pixel has. */
  const person = (printed: (x: number, y: number) => boolean) => {
    const n = size * size
    const pixels = Array.from({ length: n }, (_, i) => i)
    const colour = pixels.map((i) => printed(i % size, Math.floor(i / size)))
    return {
      best: new Uint8Array(n),
      pixels,
      size,
      lab: Float32Array.from({ length: n * 3 }, (_, o) => (colour[Math.floor(o / 3)] ? [36, 30, 20] : [9, 0, 0])[o % 3]),
      groups: Uint8Array.from(colour, (yes) => (yes ? 1 : 0)),
      part: Int8Array.from(pixels, (i) => (i % size < 16 ? 2 : i % size >= 64 ? 1 : TRUNK)),
      high: Float32Array.from(pixels, (i) => 1.4 - Math.floor(i / size) * 0.005),
    }
  }

  it('is told from the top in it', () => {
    const found = openShirt(person((x) => x < 24 || x >= 56))
    expect(found?.[40 * size + 20]).toBe(0)
    expect(found?.[40 * size + 40]).toBe(1)
  })

  it('is no plain shirt, no print on the chest and no pair of coloured sleeves', () => {
    expect(openShirt(person(() => true))).toBeNull()
    expect(openShirt(person((x, y) => x < 26 || x >= 54 || y < 20 || y > 55))).toBeNull()
    expect(openShirt(person((x) => x < 16 || x >= 64))).toBeNull()
  })

  it('goes on around the back from the edges of the top', () => {
    const [W, H] = [160, 200]
    const cells = W * H
    const known = Uint8Array.from({ length: cells }, (_, i) => (i % W >= 60 && i % W < 100 ? 1 : 0))
    const label = Int8Array.from(known, (k) => (k ? 0 : -1))
    const back = { label: new Int8Array(cells), tone: new Float32Array(cells * 3) }
    const roll = { part: TRUNK, columns: W, rows: H, triangle: new Int32Array(cells) } as never
    expect(openFront({ roll, known, firm: known.slice(), label }, back, 1, 0, [0.5, 0.2, 0.1])).toBe(true)
    const row = 120 * W
    expect([10, 50, 80, 110, 150].map((c) => back.label[row + c])).toEqual([1, 1, 0, 1, 1])
    expect(back.tone[(row + 10) * 3]).toBeCloseTo(0.5)
  })
})

describe('repeating a print', () => {
  it('takes the largest whole piece', () => {
    const yes = Uint8Array.from({ length: 100 }, (_, i) => (i % 10 >= 2 && i % 10 < 8 && i >= 30 ? 1 : 0))
    expect(largest(yes, 10, 10)).toEqual({ x: 2, y: 3, width: 6, height: 7 })
    expect(largest(new Uint8Array(100), 10, 10)).toBeNull()
  })

  it('has no seams', () => {
    for (let v = -40; v < 40; v++) expect(Math.abs(mirrored(v + 1, 12) - mirrored(v, 12))).toBeLessThanOrEqual(1)
  })
})
