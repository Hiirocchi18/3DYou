import { describe, expect, it } from 'vitest'
import { browsOf } from '@/bake/brows'
import { BROWS, OVAL } from '@/bake/rings'
import type { FaceResult } from '@/photo/types'

const SIZE = 300
/** Pixels to a millimetre. */
const MM = 1.5
const SKIN = [205, 160, 140]
const HAIR = [70, 48, 38]

/** A face with its landmark brows in the usual place. `paint` draws over the skin, in millimetres from the middle between the brows. */
function photo(paint: (x: number, y: number) => number[] | null) {
  const image = { width: SIZE, height: SIZE, data: new Uint8ClampedArray(SIZE * SIZE * 4).fill(255) }
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) (paint((x + 0.5 - 150) / MM, (y + 0.5 - 120) / MM) ?? SKIN).forEach((v, c) => (image.data[(y * SIZE + x) * 4 + c] = v))
  const points = new Float32Array(478 * 3)
  const put = (id: number, x: number, y: number) => points.set([150 + x * MM, 120 + y * MM, 0], id * 3)
  OVAL.forEach((id, i) => put(id, 70 * Math.sin((i / OVAL.length) * 2 * Math.PI), 30 - 85 * Math.cos((i / OVAL.length) * 2 * Math.PI)))
  // straight brows from 12 to 50 mm, 5 mm thick
  for (const [side, ring] of [[-1, BROWS[0]], [1, BROWS[1]]] as const)
    ring.forEach((id, i) => put(id, side * (i < 5 ? 50 - i * 9.5 : 12 + (i - 5) * 9.5), i < 5 ? -2.5 : 2.5))
  const face: FaceResult = { points, expression: {} } as unknown as FaceResult
  const at = browsOf(face, { x: 0, y: 0, scale: 1, image }, MM)
  return (x: number, y: number) => at(150 + x * MM, 120 + y * MM)
}

/** The middle line of a brow whose arch rises by 7 mm above the landmarks. */
const arch = (x: number) => -7 * Math.sin((Math.PI * Math.min(1, Math.max(0, (Math.abs(x) - 12) / 38))) ** 1)
const arched = (x: number, y: number) => (Math.abs(x) > 12 && Math.abs(x) < 50 && Math.abs(y - arch(x)) < 2.5 ? HAIR : null)

describe('brows in the photo', () => {
  it('follows an arch that lies above the landmarks', () => {
    const brow = photo(arched)
    for (const x of [-31, -22, 22, 31, 40]) expect(brow(x, arch(x)), `${x} mm`).toBeGreaterThan(0.8)
    // where the landmarks say brow, but the photo shows skin
    expect(brow(31, 1.5)).toBeLessThan(0.1)
    expect(brow(0, 0)).toBeLessThan(0.05)
  })

  it('does not take a shaded side of the face for a brow', () => {
    const shade = (x: number, y: number) => (x > 5 ? (arched(x, y) ?? SKIN).map((v) => v * 0.45) : arched(x, y))
    const brow = photo(shade)
    expect(brow(31, arch(31))).toBeGreaterThan(0.6)
    expect(brow(31, 4)).toBeLessThan(0.1)
    expect(brow(20, -12)).toBeLessThan(0.1)
  })

  it('leaves out a strand that crosses the brow', () => {
    const brow = photo((x, y) => (Math.abs(x - 28 + y * 0.2) < 1.2 && y < -8 ? HAIR : arched(x, y)))
    expect(brow(31, arch(31))).toBeGreaterThan(0.7)
    expect(brow(30, -14)).toBeLessThan(0.2)
  })

  it('keeps to the landmarks when the brow can hardly be seen', () => {
    const brow = photo(() => null)
    expect(brow(31, 0)).toBeGreaterThan(0.9)
    expect(brow(31, -8)).toBe(0)
  })
})
