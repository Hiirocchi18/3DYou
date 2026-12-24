import { describe, expect, it } from 'vitest'
import { CLOTH, OTHER, Shot, SKIN } from '@/bake/shot'
import { plane, type Plane } from '@/core/image'
import type { View } from '@/photo/types'

const WIDE = 200

/** A square view around a place in the photo, all of it one material. */
function view(cx: number, cy: number, half: number, size: number, what: 'clothes' | 'bodySkin', facing: [number, number, number]): View {
  const full = (value: number): Plane => ({ ...plane(size, size), data: new Float32Array(size * size).fill(value) })
  const classes = { background: full(0), hair: full(0), bodySkin: full(0), faceSkin: full(0), clothes: full(0), other: full(0) }
  classes[what] = full(1)
  const normals = { width: size, height: size, data: Float32Array.from({ length: size * size * 3 }, (_, i) => facing[i % 3]) }
  return { crop: { cx, cy, half }, size, image: { width: 1, height: 1, data: new Uint8ClampedArray(4) }, matte: full(1), classes, normals } as unknown as View
}

/** The head's view covers the upper middle of the photo, the one of the whole person all of it. */
function shot(colour = (_x: number, _y: number) => [128, 128, 128]) {
  const image = { width: WIDE, height: WIDE, data: new Uint8ClampedArray(WIDE * WIDE * 4) }
  for (let y = 0; y < WIDE; y++) for (let x = 0; x < WIDE; x++) image.data.set([...colour(x, y), 255], (y * WIDE + x) * 4)
  const head = view(100, 60, 40, 160, 'bodySkin', [0, 0, 1])
  const body = view(100, 100, 100, 200, 'clothes', [0.6, 0, 0.8])
  const points = new Float32Array([-0.2, -0.2, -2, 0.2, -0.2, -2, 0, 0.2, -2])
  return new Shot({ image, x: 0, y: 0, scale: 1 }, { width: WIDE, height: WIDE, focal: 400, cx: 100, cy: 100 }, { head, body }, points, [0, 1, 2])
}

describe('what the views tell about a pixel', () => {
  it('goes from one view over into the other without a border', () => {
    const it = shot()
    const out = new Float32Array(4)
    let last = -1
    for (let y = 60; y < 130; y++) {
      it.material(100.5, y + 0.5, out)
      expect(out[SKIN] + out[CLOTH]).toBeCloseTo(1, 5)
      // from the head downwards there is less and less skin, never by a jump
      if (last >= 0) expect(Math.abs(out[SKIN] - last)).toBeLessThan(0.3)
      expect(out[SKIN]).toBeLessThanOrEqual(last < 0 ? 1 : last + 1e-6)
      last = out[SKIN]
    }
    it.material(100.5, 60.5, out)
    expect(out[SKIN]).toBeCloseTo(1, 5)
    it.material(100.5, 140.5, out)
    expect(out[CLOTH]).toBeCloseTo(1, 5)
    expect(out[OTHER]).toBe(0)
  })

  it('has directions of length one where both views mix', () => {
    const it = shot()
    const n = new Float64Array(3)
    for (const y of [60, 88, 92, 96, 140]) {
      expect(it.normal(100, y, n)).toBe(true)
      expect(Math.hypot(...n)).toBeCloseTo(1, 5)
    }
    it.normal(100, 140, n)
    expect(n[0]).toBeCloseTo(0.6, 2)
    expect(it.normal(-20, 100, n)).toBe(false)
  })

  it('knows no material and no skin outside the photo', () => {
    const it = shot()
    const out = new Float32Array(4)
    expect(it.material(-30, 100, out)).toBe(0)
    expect(Math.max(...out)).toBe(0)
    expect(it.skinAway(-30, 100)).toBe(Infinity)
  })
})

describe('the colours of a photo', () => {
  it('are linear, exact in the middle of a pixel, and hardly beyond those around', () => {
    const it = shot((x) => (x < 100 ? [0, 0, 0] : [255, 255, 255]))
    const rgb = [0, 0, 0]
    it.color(50.5, 50.5, rgb)
    expect(rgb).toEqual([0, 0, 0])
    it.color(150.5, 50.5, rgb)
    for (const v of rgb) expect(v).toBeCloseTo(1, 5)
    // a sharp edge overshoots with this filter when nothing holds it; a little of that is crispness
    for (let x = 97; x < 104; x += 0.1) {
      it.color(x, 50.5, rgb)
      for (const v of rgb) expect(v >= 0 && v <= 1.0601).toBe(true)
    }
  })
})

describe('what lies in front', () => {
  it('hides what is behind it', () => {
    const it = shot()
    // the triangle stands two metres away around the middle of the photo
    expect(it.visible(100.5, 105.5, 1 / 2)).toBe(1)
    expect(it.visible(100.5, 105.5, 1 / 2.2)).toBe(0)
    expect(it.visible(20.5, 20.5, 1 / 2.2)).toBe(1)
    expect(it.visible(-5, 20, 1 / 2)).toBe(0)
  })
})
