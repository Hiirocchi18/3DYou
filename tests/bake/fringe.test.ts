import { describe, expect, it } from 'vitest'
import { fringeOf, mixture } from '@/bake/fringe'
import { distanceTo, linearToSrgb, plane } from '@/core/image'

type Rgb = [number, number, number]
const BLUE: Rgb = [0.5, 0.66, 0.72]
const YELLOW: Rgb = [0.95, 0.5, 0.04]

describe('the edge of a person', () => {
  it('is a mixture with the wall only where its hue moves towards it', () => {
    const mix = (t: number) => BLUE.map((v, c) => v + t * (YELLOW[c] - v)) as Rgb
    expect(mixture(mix(0.3), BLUE, YELLOW)).toBeCloseTo(0.3, 5)
    // a fold is darker, not yellow
    expect(mixture(BLUE.map((v) => v * 0.7) as Rgb, BLUE, YELLOW)).toBe(0)
    // a white wall lights up the edge of a black coat, and a dark one says nothing about the shade side of a white shirt
    expect(mixture([0.2, 0.2, 0.2], [0.02, 0.02, 0.02], [0.8, 0.8, 0.8])).toBeCloseTo(0.23, 2)
    expect(mixture([0.5, 0.5, 0.5], [0.8, 0.8, 0.8], [0.02, 0.02, 0.02])).toBe(0)
  })

  it('loses its worth where the wall shines through, and keeps it in front of a wall of the same colour', () => {
    const N = 80
    const view = (wall: Rgb) => {
      const matte = plane(N, N)
      const image = { width: N, height: N, data: new Uint8ClampedArray(N * N * 4).fill(255) }
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          // blurred over five pixels, while the outline of the network is sharp
          const t = Math.min(1, Math.max(0, (24 - x) / 5))
          matte.data[y * N + x] = x >= 20 ? 1 : 0
          image.data.set(BLUE.map((v, c) => linearToSrgb(v + t * (wall[c] - v)) * 255), (y * N + x) * 4)
        }
      const border = distanceTo({ ...matte, data: matte.data.map((a) => 1 - a) }, 0.5)
      return fringeOf({ crop: { cx: 40, cy: 40, half: 40 }, size: N, image, matte }, border)
    }
    const at = (p: ReturnType<typeof view>, x: number) => p.data[40 * N + x]
    const lost = view(YELLOW)
    expect(at(lost, 20)).toBe(1)
    expect(at(lost, 22)).toBe(1)
    expect(at(lost, 25)).toBeLessThan(0.05)
    expect(at(lost, 50)).toBe(0)
    expect(Math.max(...view([0.52, 0.66, 0.7]).data)).toBe(0)
  })
})
