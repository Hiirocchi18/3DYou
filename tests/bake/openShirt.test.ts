import { describe, expect, it } from 'vitest'
import { belowCollar, collarInside, largest, mirrored, openFront } from '@/bake/openShirt'
import { openShirt } from '@/fit/layers'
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

describe('the edge of an open shirt', () => {
  const [W, H] = [160, 200]
  const cells = W * H
  /** The top shows between columns 60 and 100, and further out where the inner side of a dark collar looks like it. */
  const inner = (r: number, c: number) => c >= (r > 95 && r < 130 ? 30 : 60) && c < 100
  const beside = (r: number, c: number) => (c >= 40 && c < 60) || (c >= 100 && c < 120) ? r > 0 : false
  const shirt = (r: number, c: number) => !inner(r, c) && beside(r, c)
  const fill = (f: (r: number, c: number) => number) => Array.from({ length: cells }, (_, i) => f(Math.floor(i / W), i % W))

  it('stays where the photo shows it beside the top', () => {
    const known = Uint8Array.from(fill((r, c) => (inner(r, c) || shirt(r, c) ? 1 : 0)))
    const label = Int8Array.from(fill((r, c) => (inner(r, c) ? 0 : shirt(r, c) ? 1 : -1)))
    const back = { label: Int8Array.from(fill((r, c) => (inner(r, c) ? 0 : 1))), tone: new Float32Array(cells * 3) }
    const roll = { part: TRUNK, columns: W, rows: H, triangle: new Int32Array(cells) } as never
    expect(openFront({ roll, known, firm: known.slice(), label }, back, 1, 0, [0.5, 0.2, 0.1])).toBe(true)
    for (const r of [60, 76, 150, 165]) for (const c of [45, 55, 105]) expect([r, c, back.label[r * W + c]]).toEqual([r, c, 1])
    expect(back.label[112 * W + 45]).toBe(0)
    expect(back.label[150 * W + 80]).toBe(0)
  })
})

describe('the collar of an open shirt', () => {
  const [W, H] = [200, 220]
  const cells = W * H
  const at = (r: number, c: number) => r * W + c
  /** Armholes from row 60 on, the front opening around column 100 and in it a neckline that rises from row 90 to row 40. */
  const triangle = Int32Array.from({ length: cells }, (_, i) => {
    const [r, c] = [Math.floor(i / W), i % W]
    return r >= 60 && r < 140 && (Math.abs(c - 45) < 8 || Math.abs(c - 155) < 8) ? -1 : 0
  })
  const roll = { part: TRUNK, columns: W, rows: H, triangle } as never
  const neckline = (c: number) => 90 - 50 * ((c - 100) / 30) ** 2
  /** 0 top, 1 shirt, -1 skin; what lies beside the neck above row 70 is the shaded inside of the collar. */
  const seen = (r: number, c: number, collar: number) => {
    if (c < 60 || c >= 140 || r < 20) return -2
    if (c < 70 || c >= 130) return r < 70 ? collar : 1
    return r < neckline(c) ? -1 : 0
  }
  const look = (collar: number) => {
    const all = Array.from({ length: cells }, (_, i) => seen(Math.floor(i / W), i % W, collar))
    return { roll, known: Uint8Array.from(all, (l) => (l > -2 ? 1 : 0)), label: Int8Array.from(all, (l) => Math.max(-1, l)) }
  }

  it('is not the top, although it looks like it from inside', () => {
    const photo = look(0)
    expect(collarInside(photo, 1, 0)).toBe(20 * 50)
    for (const [r, c] of [[25, 65], [68, 62], [30, 135]]) expect(photo.label[at(r, c)]).toBe(1)
    // the top itself, up to where its neckline ends at the sides
    for (const [r, c] of [[92, 100], [60, 74], [80, 125]]) expect(photo.label[at(r, c)]).toBe(0)
  })

  it('hides the neckline of the top behind it', () => {
    const photo = look(1)
    const label = new Int8Array(cells)
    belowCollar(photo, { label }, 0)
    expect([10, 190].map((c) => [label[at(20, c)], label[at(40, c)], label[at(60, c)]])).toEqual([[-1, -1, 0], [-1, -1, 0]])
  })

  it('leaves a top with a high collar as it is', () => {
    const photo = look(0)
    // skin above it all around the front
    for (let c = 60; c < 140; c++) for (let r = 20; r < 26; r++) photo.label[at(r, c)] = -1
    const before = photo.label.slice()
    expect(collarInside(photo, 1, 0)).toBe(0)
    expect(photo.label).toEqual(before)
    const label = new Int8Array(cells)
    belowCollar(photo, { label }, 0)
    expect(label.every((l) => l === 0)).toBe(true)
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
