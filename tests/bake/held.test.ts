import { describe, expect, it } from 'vitest'
import { foreign, heldIn } from '@/bake/held'
import { SKIN, type Shot } from '@/bake/shot'
import { linearToSrgb, rgba } from '@/core/image'
import type { Vec3 } from '@/core/vec'

const SIZE = 160
const TONE: Vec3 = [0.45, 0.24, 0.16]
const LIGHT = new Float32Array(27).fill(0)
LIGHT.set([1, 1, 1])

/** A hand as a flat piece of skin of 16 cm, one pixel to a millimetre. `paint` tells the colour of a pixel. */
function handOf(paint: (x: number, y: number) => Vec3) {
  const image = rgba(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) image.data.set([...paint(x, y).map((v) => Math.round(255 * linearToSrgb(v))), 255], (y * SIZE + x) * 4)
  const shot = {
    camera: { width: SIZE, height: SIZE, focal: 1000, cx: SIZE / 2, cy: SIZE / 2 },
    image,
    material: (_x: number, _y: number, out: Float32Array) => ((out[SKIN] = 1), 1),
    normal: (_x: number, _y: number, out: Float64Array) => (out.set([0, 0, 1]), true),
  } as unknown as Shot
  const points = Float32Array.from([-0.08, 0.08, -1, -0.08, -0.08, -1, 0.08, -0.08, -1, 0.08, 0.08, -1])
  return { shot, points, triangles: [0, 1, 2, 0, 2, 3] }
}

describe('things in a hand', () => {
  it('are told from its skin and its shadows', () => {
    const shaded: Vec3 = [TONE[0] * 0.3, TONE[1] * 0.2, TONE[2] * 0.16]
    const { shot, points, triangles } = handOf((x, y) => (y > 60 && y < 80 ? [0.012, 0.012, 0.013] : y > 100 && y < 120 && x > 60 && x < 90 ? [0.3, 0.5, 0.06] : x < 40 ? shaded : TONE))
    const at = heldIn(shot, LIGHT, TONE, points, [{ triangles, tips: [] }])!
    for (const [x, y] of [[80, 70], [20, 70], [75, 110]]) expect(at(x, y)).toBe(1)
    for (const [x, y] of [[80, 30], [20, 30], [120, 110], [20, 140]]) expect(at(x, y)).toBe(0)
  })

  it('are no nails with dark varnish, and no hand means nothing', () => {
    const { shot, points, triangles } = handOf((x, y) => (Math.hypot(x - 50, y - 50) < 6 ? [0.012, 0.012, 0.014] : TONE))
    expect(heldIn(shot, LIGHT, TONE, points, [{ triangles, tips: [[50, 44]] }])).toBeNull()
    expect(heldIn(shot, LIGHT, TONE, points, [{ triangles, tips: [[120, 44]] }])!(50, 50)).toBe(1)
    expect(heldIn(shot, LIGHT, TONE, points, [{ triangles: [], tips: [] }])).toBeNull()
  })

  it('look neutral in the dark, or green', () => {
    expect(foreign(-1.8, -0.3, 0)).toBe(true)
    expect(foreign(-1.8, 0.3, 0.1)).toBe(false)
    expect(foreign(0.3, 0, -0.2)).toBe(true)
    expect(foreign(0.8, -0.2, -0.05)).toBe(false)
  })
})
