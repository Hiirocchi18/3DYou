import { describe, expect, it } from 'vitest'
import { luminance } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import { unmixEye } from '@/scan/unmix'

const PARTS: Record<'white' | 'iris' | 'pupil' | 'skin', Vec3> = { white: [0.3, 0.27, 0.25], iris: [0.03, 0.06, 0.08], pupil: [0.004, 0.004, 0.004], skin: [0.45, 0.25, 0.17] }

/** An eye as a camera would see it: drawn finely and averaged with a soft window. */
function photograph(radius: number, blur: number) {
  const [cx, cy] = [40.3, 30.6]
  const opening = Array.from({ length: 24 }, (_, i): [number, number] => {
    const a = (i / 24) * Math.PI * 2
    return [cx + Math.cos(a) * 2.3 * radius, cy + Math.sin(a) * 0.95 * radius]
  })
  const inside = (x: number, y: number) => ((x - cx) / (2.3 * radius)) ** 2 + ((y - cy) / (0.95 * radius)) ** 2 < 1
  const sharp = (x: number, y: number): Vec3 => {
    if (!inside(x, y)) return PARTS.skin
    const d = Math.hypot(x - cx, y - cy) / radius
    return d < 0.36 ? PARTS.pupil : d < 1 ? PARTS.iris : PARTS.white
  }
  const cache = new Map<string, Vec3>()
  const colour = (x: number, y: number): Vec3 => {
    const key = `${Math.floor(x)} ${Math.floor(y)}`
    let sum = cache.get(key)
    if (sum) return sum
    sum = [0, 0, 0]
    let all = 0
    for (let j = -12; j <= 12; j++)
      for (let i = -12; i <= 12; i++) {
        const [dx, dy] = [i / 4, j / 4]
        const w = Math.exp(-0.5 * ((dx * dx + dy * dy) / blur ** 2))
        const rgb = sharp(Math.floor(x) + 0.5 + dx, Math.floor(y) + 0.5 + dy)
        for (let c = 0; c < 3; c++) sum[c] += w * rgb[c]
        all += w
      }
    sum = sum.map((v) => v / all) as Vec3
    cache.set(key, sum)
    return sum
  }
  return { colour, place: { opening, iris: [cx, cy] as [number, number], radius } }
}

describe('small eyes', () => {
  const usual = { white: [0.28, 0.26, 0.24] as Vec3, iris: [0.05, 0.024, 0.01] as Vec3, pupil: [0.004, 0.004, 0.004] as Vec3 }
  for (const [radius, blur] of [[3.5, 0.8], [6, 1], [18, 1.2]])
    it(`tell the colour of an iris of ${radius} pixels`, () => {
      const { colour, place } = photograph(radius, blur)
      const { white, iris } = unmixEye(colour, place, usual)
      // a blue iris in a frame of skin looks brown in single pixels
      expect(iris[2]).toBeGreaterThan(iris[0] * 1.5)
      expect(luminance(...iris) / luminance(...PARTS.iris)).toBeGreaterThan(0.7)
      expect(luminance(...iris) / luminance(...PARTS.iris)).toBeLessThan(1.4)
      expect(luminance(...white) / luminance(...PARTS.white)).toBeGreaterThan(0.8)
      expect(luminance(...white) / luminance(...PARTS.white)).toBeLessThan(1.2)
    })
})
