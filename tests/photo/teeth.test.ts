import { describe, expect, it } from 'vitest'
import { linearToSrgb, type Rgba } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import { settleLips } from '@/fit/lips'
import { readMouth } from '@/photo/teeth'
import type { Detail, FaceResult } from '@/photo/types'

const LIP: Vec3 = [0.34, 0.12, 0.1]
const TEETH: Vec3 = [0.42, 0.36, 0.27]
const DARK: Vec3 = [0.03, 0.012, 0.01]
/** Landmarks of the outer and inner edges, from the right corner to the left one. */
const RINGS = {
  outerUp: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291],
  innerUp: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308],
  innerLow: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308],
  outerLow: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291],
}
const WIDTH = 60
const [LEFT, MIDDLE] = [30, 40]

interface Drawn {
  /** Height of the opening in the middle, and what the landmarks say it is. */
  gap: number
  claimed?: number
  upper?: number
  lower?: number
}

/** A mouth of 60 pixels, drawn sharp and then blurred like a photo. */
function mouth({ gap, claimed = gap, upper = 0, lower = 0 }: Drawn): { face: FaceResult; detail: Detail } {
  const [w, h] = [120, 80]
  const arch = (x: number) => Math.sqrt(Math.max(0, 1 - ((x - LEFT - WIDTH / 2) / (WIDTH / 2)) ** 2))
  const colors = Array.from({ length: w * h }, (_, i) => {
    const [x, y] = [(i % w) + 0.5, Math.floor(i / w) + 0.5]
    const [from, to] = [MIDDLE - (gap / 2) * arch(x), MIDDLE + (gap / 2) * arch(x)]
    if (y < from || y > to || arch(x) === 0) return LIP
    const share = (y - from) / (to - from)
    return share < upper || share > 1 - lower ? TEETH : DARK
  })
  // a seam of shadow remains between closed lips
  if (!gap) for (let x = LEFT; x < LEFT + WIDTH; x++) colors[(MIDDLE + 2) * w + x] = DARK
  const image: Rgba = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) {
        let [sum, total] = [0, 0]
        for (let j = -2; j <= 2; j++)
          for (let i = -2; i <= 2; i++) {
            const k = Math.exp(-(i * i + j * j) / 1.3)
            sum += k * colors[Math.min(h - 1, Math.max(0, y + j)) * w + Math.min(w - 1, Math.max(0, x + i))][c]
            total += k
          }
        image.data[(y * w + x) * 4 + c] = 255 * linearToSrgb(sum / total)
      }
  const points = new Float32Array(478 * 3)
  const put = (ids: number[], y: (x: number) => number) =>
    ids.forEach((id, i) => {
      const x = LEFT + (WIDTH * i) / (ids.length - 1)
      points.set([x, y(x), 0], id * 3)
    })
  put(RINGS.outerUp, (x) => MIDDLE - (gap / 2 + 9) * arch(x))
  put(RINGS.outerLow, (x) => MIDDLE + (gap / 2 + 11) * arch(x))
  put(RINGS.innerUp, (x) => MIDDLE - (claimed / 2) * arch(x))
  put(RINGS.innerLow, (x) => MIDDLE + (claimed / 2) * arch(x))
  return { face: { points, expression: { jawOpen: 0.1 } } as unknown as FaceResult, detail: { image, x: 0, y: 0, scale: 1 } as Detail }
}
const read = (drawn: Drawn) => {
  const { face, detail } = mouth(drawn)
  return readMouth(face, detail)
}

describe('the mouth in the photo', () => {
  it('shows how far both rows of teeth reach', () => {
    const look = read({ gap: 14, upper: 0.5, lower: 0.25 })!
    expect(look.upper).toBeGreaterThan(0.4)
    expect(look.upper).toBeLessThan(0.62)
    expect(look.lower).toBeGreaterThan(0.12)
    expect(look.lower).toBeLessThan(0.36)
    TEETH.forEach((v, c) => expect(look.teeth![c]).toBeGreaterThan(v * 0.75))
    TEETH.forEach((v, c) => expect(look.teeth![c]).toBeLessThan(v * 1.25))
    expect(look.gap).toBeCloseTo(14, 0)
  })

  it('shows teeth behind the upper lip alone, even in an opening of a few pixels', () => {
    const look = read({ gap: 7, upper: 0.5 })!
    expect(look.upper).toBeGreaterThan(0.3)
    expect(look.upper).toBeLessThan(0.7)
    expect(look.lower).toBeLessThan(0.15)
  })

  it('tells two rows that touch from a single one by the line between them', () => {
    const touching = read({ gap: 12, upper: 0.55, lower: 0.36 })!
    expect(Math.abs(touching.upper - 0.55)).toBeLessThan(0.12)
    expect(Math.abs(touching.lower - 0.36)).toBeLessThan(0.12)
    const single = read({ gap: 12, upper: 1 })!
    expect([single.upper, single.lower]).toEqual([1, 0])
    TEETH.forEach((v, c) => expect(single.teeth![c]).toBeCloseTo(v, 1))
  })

  it('is dark when no teeth show', () => {
    const look = read({ gap: 10 })!
    expect([look.upper, look.lower, look.teeth]).toEqual([0, 0, null])
    expect(look.dark![0]).toBeLessThan(0.1)
  })

  it('tells nothing when the lips are closed', () => {
    expect(read({ gap: 0, claimed: 1.2 })).toBeNull()
  })
})

describe('the lips of a smile', () => {
  it('end where the teeth begin, and not where the landmarks run over them', () => {
    const { face, detail } = mouth({ gap: 14, claimed: 10, upper: 1 })
    const settled = settleLips(face, detail)
    expect(Math.abs(settled.points[13 * 3 + 1] - (MIDDLE - 7))).toBeLessThan(0.7)
    expect(Math.abs(settled.points[14 * 3 + 1] - (MIDDLE + 7))).toBeLessThan(0.7)
    // the outer edges stay, and so does the expression
    for (const id of [0, 17]) expect(settled.points[id * 3 + 1]).toBeCloseTo(face.points[id * 3 + 1], 5)
    expect(settled.expression).toEqual(face.expression)
  })
})

describe('lips that are slightly parted', () => {
  it('end where it gets dark, when the landmarks claim more', () => {
    const { face, detail } = mouth({ gap: 6, claimed: 8 })
    const settled = settleLips(face, detail)
    expect(Math.abs(settled.points[13 * 3 + 1] - (MIDDLE - 3))).toBeLessThan(0.6)
    expect(Math.abs(settled.points[14 * 3 + 1] - (MIDDLE + 3))).toBeLessThan(0.6)
    for (const id of [0, 17]) expect(settled.points[id * 3 + 1]).toBeCloseTo(face.points[id * 3 + 1], 5)
    // the jaw is less open then
    expect(settled.expression.jawOpen).toBeLessThan(0.09)
    expect(settled.expression.jawOpen).toBeGreaterThan(0.06)
  })

  it('never end further out than the landmarks say', () => {
    const { face, detail } = mouth({ gap: 10, claimed: 8 })
    expect(settleLips(face, detail)).toBe(face)
  })
})

describe('closed lips', () => {
  it('meet in the dark line between them', () => {
    const { face, detail } = mouth({ gap: 0, claimed: 1.2 })
    const settled = settleLips(face, detail)
    for (const id of [13, 14, 82, 87, 312, 317]) expect(settled.points[id * 3 + 1]).toBeCloseTo(MIDDLE + 2.5, 0)
    expect(settled.points[13 * 3 + 1]).toBeCloseTo(settled.points[14 * 3 + 1], 3)
    expect(settled.expression.jawOpen).toBe(0)
    // the outer edges stay
    for (const id of [0, 17]) expect(settled.points[id * 3 + 1]).toBeCloseTo(face.points[id * 3 + 1], 5)
  })

  it('leave an open mouth as it is', () => {
    const { face, detail } = mouth({ gap: 10, upper: 0.4 })
    expect(settleLips(face, detail)).toBe(face)
  })
})
