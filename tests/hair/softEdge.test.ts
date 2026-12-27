import { describe, expect, it } from 'vitest'
import type { PhotoSurface } from '@/avatar/types'
import { plane, samplePlane } from '@/core/image'
import { hash } from '@/hair/scalp'
import { PhotoHair } from '@/hair/photoView'
import { flyaway, softEdge } from '@/hair/softEdge'
import { POINTS } from '@/hair/strands'

const SIZE = 160
const FAR = 3
/** Metres of a pixel. */
const GRAIN = 0.0013
const FOCAL = FAR / GRAIN

/** Dark hair on the left of a picture, and on the right a forehead or the sky. The hair is dense from `thin` metres behind its border on. */
function half(face: boolean, thin = 0): PhotoSurface {
  const [hair, skin, sky, none, depth] = Array.from({ length: 5 }, () => plane(SIZE, SIZE))
  const image = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x
      const inside = (SIZE / 2 - x - 0.5) * GRAIN
      hair.data[i] = inside > 0 ? 1 : 0
      ;(face ? skin : sky).data[i] = 1 - hair.data[i]
      depth.data[i] = inside > 0 || face ? FAR : 0
      const dark = inside <= 0 ? 0 : thin ? Math.min(1, inside / thin) : 1
      const line = 0.9 + 0.2 * hash(i)
      image.set([200 - 170 * dark * line, 160 - 135 * dark * line, 140 - 120 * dark * line], i * 4)
    }
  const all = { ...hair, data: hair.data.map((v, i) => v + skin.data[i]) }
  return {
    camera: { width: SIZE, height: SIZE, focal: FOCAL, cx: SIZE / 2, cy: SIZE / 2 },
    depth,
    view: {
      size: SIZE,
      crop: { cx: SIZE / 2, cy: SIZE / 2, half: SIZE / 2 },
      image: { width: SIZE, height: SIZE, data: image },
      matte: all,
      classes: { background: sky, hair, faceSkin: skin, bodySkin: none, clothes: none, other: none },
      normals: { width: SIZE, height: SIZE, data: new Float32Array(SIZE * SIZE * 3) },
    },
  } as unknown as PhotoSurface
}

/** `count` hairs of 14 cm that all run along the border on one line, a millimetre before it, and have their roots at `root`. */
function contour(count: number, root: number): Float32Array {
  const out = new Float32Array(count * POINTS * 3)
  for (let s = 0; s < count; s++)
    for (let i = 0; i < POINTS; i++) out.set([i ? 0.001 : root, 0.08 - (hash(s) * 0.12 + (0.04 * i) / (POINTS - 1)), -FAR], (s * POINTS + i) * 3)
  return out
}
/** Combed over from far away, or grown out of the skin there. */
const AWAY = -0.05
const HERE = -0.004

const air = { at: () => 1, push: () => undefined }
const scene = (surface: PhotoSurface) => ({ views: [new PhotoHair(surface, SIZE)], field: air }) as unknown as Parameters<typeof softEdge>[0]
/** Millimetres of every point behind the border, without the first ones, which their root holds. */
const depths = (positions: Float32Array) => Array.from({ length: positions.length / 3 }, (_, i) => i).filter((i) => i % POINTS > 3).map((i) => -positions[i * 3] * 1000)
const share = (list: number[], of: (v: number) => boolean) => list.filter(of).length / list.length

describe('the border of the hair', () => {
  it('is no line of strands', () => {
    const positions = contour(900, AWAY)
    const { gone } = softEdge(scene(half(false)), positions, new Float32Array(900).fill(0.0001))
    const now = depths(positions)
    expect(gone.size).toBe(0)
    // nearly all go back to the border and into the hair, but not far and not all to the same place, and a few stay
    expect(share(now, (v) => v > -0.6)).toBeGreaterThan(0.95)
    expect(share(now, (v) => v > 0.5)).toBeGreaterThan(0.6)
    expect(share(now, (v) => v < -0.6)).toBeGreaterThan(0.002)
    expect(Math.max(...now)).toBeLessThan(7)
    const mean = now.reduce((sum, v) => sum + v, 0) / now.length
    expect(Math.sqrt(now.reduce((sum, v) => sum + (v - mean) ** 2, 0) / now.length)).toBeGreaterThan(0.6)
  })

  it('is thin for a centimetre where hair grows out of the skin', () => {
    const [grown, laid] = [HERE, AWAY].map((root) => {
      const positions = contour(900, root)
      expect(softEdge(scene(half(true)), positions, new Float32Array(900).fill(0.0001)).gone.size).toBe(0)
      return depths(positions)
    })
    // hair that only lies before a face stays about where the photo shows it, or a gap would open beside an ear
    expect(share(laid, (v) => v > 5)).toBe(0)
    expect(share(grown, (v) => v > 5)).toBeGreaterThan(0.5)
  })

  it('shows as much hair as the photo does', () => {
    const early = (thin: number) => {
      const positions = contour(900, HERE)
      softEdge(scene(half(true, thin)), positions, new Float32Array(900).fill(0.0001))
      return share(depths(positions), (v) => v > 1 && v < 6)
    }
    expect(early(0.03)).toBeLessThan(early(0) * 0.8)
  })

  it('has no roots on bare skin', () => {
    expect(softEdge(scene(half(true)), contour(900, 0.002), new Float32Array(900).fill(0.0001)).gone.size).toBeGreaterThan(890)
  })

  it('leaves hair that is thin already as it is', () => {
    const positions = contour(3, AWAY).map((v, i) => (i % 3 ? v : v - 0.004))
    const before = positions.slice()
    softEdge(scene(half(false)), positions, new Float32Array(3).fill(0.0001))
    expect(positions).toEqual(before)
  })
})

describe('single hairs beside the outline', () => {
  it('leave it in a bow for a few centimetres and do not run beside it like wires', () => {
    const long = 3000
    const positions = new Float32Array(long * POINTS * 3)
    for (let s = 0; s < long; s++) for (let i = 0; i < POINTS; i++) positions.set([-0.002, 0.09 - (0.18 * i) / (POINTS - 1), -FAR], (s * POINTS + i) * 3)
    const moved = flyaway(scene(half(false)), positions, new Float32Array(long).fill(0.0001))
    expect(moved.size).toBeGreaterThan(10)
    expect(moved.size).toBeLessThan(long * 0.03)
    for (const s of moved) {
      const xs = Array.from({ length: POINTS }, (_, i) => positions[(s * POINTS + i) * 3] * 1000)
      expect(Math.max(...xs)).toBeLessThan(7)
      // most of it stays in the hair
      expect(share(xs, (x) => x > 0)).toBeLessThan(0.62)
    }
    // against the face there are none
    expect(flyaway(scene(half(true)), positions, new Float32Array(long).fill(0.0001)).size).toBe(0)
  })

  it('knows the border', () => {
    const { edge } = new PhotoHair(half(false), SIZE)
    expect(samplePlane(edge, SIZE / 2, SIZE / 2)).toBeCloseTo(0, 5)
  })
})
