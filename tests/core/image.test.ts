import { describe, expect, it } from 'vitest'
import { boxBlur, components, distanceTo, floatImage, gaussianBlur, labToLinear, linearToLab, linearToSrgb, morph, percentile, plane, pullPush, resizePlane, samplePlane, srgbToLinear } from '@/core/image'

const from = (w: number, h: number, f: (x: number, y: number) => number) => {
  const p = plane(w, h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p.data[y * w + x] = f(x, y)
  return p
}

describe('colour', () => {
  it('round-trips sRGB and Lab', () => {
    for (const v of [0, 0.01, 0.2, 0.5, 1]) expect(linearToSrgb(srgbToLinear(v))).toBeCloseTo(v, 6)
    const colours: [number, number, number][] = [[0.8, 0.4, 0.2], [0.001, 0.002, 0.003], [1, 1, 1]]
    for (const c of colours) {
      const back = labToLinear(...linearToLab(...c))
      back.forEach((v, i) => expect(v).toBeCloseTo(c[i], 4))
    }
  })
  it('maps white to L = 100', () => {
    const [l, a, b] = linearToLab(1, 1, 1)
    expect(l).toBeCloseTo(100, 3)
    expect(a).toBeCloseTo(0, 1)
    expect(b).toBeCloseTo(0, 1)
  })
})

describe('sampling and resizing', () => {
  it('reads pixel centres exactly and interpolates between them', () => {
    const p = from(4, 3, (x, y) => x + 10 * y)
    expect(samplePlane(p, 2.5, 1.5)).toBe(12)
    expect(samplePlane(p, 2, 1.5)).toBeCloseTo(11.5, 6)
    expect(samplePlane(p, -5, -5)).toBe(0)
  })
  it('preserves the mean when shrinking by a fraction', () => {
    const p = from(10, 10, (x, y) => (x * 7 + y * 3) % 5)
    const mean = (d: Float32Array) => d.reduce((a, b) => a + b, 0) / d.length
    expect(mean(resizePlane(p, 4, 4).data)).toBeCloseTo(mean(p.data), 4)
  })
})

describe('filters', () => {
  it('keeps constants constant, borders included', () => {
    const p = plane(17, 9, 0.7)
    for (const out of [boxBlur(p, 3), boxBlur(p, 40), gaussianBlur(p, 2.5)]) out.data.forEach((v) => expect(v).toBeCloseTo(0.7, 5))
  })
  it('gives a Gaussian close to the requested width', () => {
    const p = from(101, 101, (x, y) => (x === 50 && y === 50 ? 1 : 0))
    const g = gaussianBlur(p, 6)
    let m0 = 0
    let m2 = 0
    for (let x = 0; x < 101; x++) for (let y = 0; y < 101; y++) {
      const v = g.data[y * 101 + x]
      m0 += v
      m2 += v * (x - 50) ** 2
    }
    expect(m0).toBeCloseTo(1, 4)
    expect(Math.sqrt(m2 / m0)).toBeGreaterThan(5.5)
    expect(Math.sqrt(m2 / m0)).toBeLessThan(6.5)
  })
  it('dilates and erodes', () => {
    const p = from(9, 9, (x, y) => (x === 4 && y === 4 ? 1 : 0))
    expect(morph(p, 1).data.reduce((a, b) => a + b, 0)).toBe(9)
    expect(morph(morph(p, 2), -2).data[4 * 9 + 4]).toBe(1)
  })
})

describe('components and distance', () => {
  it('labels separate blobs, largest first', () => {
    const { list, labels } = components(from(8, 4, (x) => (x < 2 || x > 4 ? 1 : 0)))
    expect(list.map((c) => c.area)).toEqual([12, 8])
    expect(labels[0]).toBe(list[1].id)
    expect(list[0]).toMatchObject({ minX: 5, maxX: 7, minY: 0, maxY: 3 })
  })
  it('matches brute-force Euclidean distance', () => {
    const seeds = [[2, 3], [11, 7]]
    const d = distanceTo(from(14, 10, (x, y) => (seeds.some(([a, b]) => a === x && b === y) ? 1 : 0)))
    for (let y = 0; y < 10; y++) for (let x = 0; x < 14; x++)
      expect(d.data[y * 14 + x]).toBeCloseTo(Math.min(...seeds.map(([a, b]) => Math.hypot(a - x, b - y))), 5)
  })
})

describe('pullPush', () => {
  it('fills holes smoothly and leaves known pixels alone', () => {
    const image = floatImage(32, 32, 1)
    const weight = plane(32, 32)
    for (let y = 0; y < 32; y++) for (const x of [0, 31]) {
      image.data[y * 32 + x] = x === 0 ? 0 : 1
      weight.data[y * 32 + x] = 1
    }
    pullPush(image, weight)
    expect(image.data[5 * 32]).toBe(0)
    expect(image.data[5 * 32 + 31]).toBe(1)
    expect(image.data[16 * 32 + 16]).toBeGreaterThan(0.3)
    expect(image.data[16 * 32 + 16]).toBeLessThan(0.7)
    image.data.forEach((v) => expect(Number.isFinite(v)).toBe(true))
  })
})

it('percentile interpolates', () => {
  expect(percentile([4, 1, 3, 2], 0.5)).toBe(2.5)
  expect(percentile([5], 0.9)).toBe(5)
})
