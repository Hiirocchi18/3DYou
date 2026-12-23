/** Colour changes that keep the difference between strands. The shader in StrandMesh does the same per frame. */
import type { HairSpec, Hex } from '@/avatar/spec'
import type { Strands } from '@/avatar/types'
import { srgbToLinear } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { hash } from './scalp'

export interface Tint {
  /** Linear RGB, null keeps the colour. */
  color: Vec3 | null
  tips: Vec3 | null
  highlights: number
  grey: number
}

export const hexToLinear = (hex: Hex): Vec3 => [1, 3, 5].map((i) => srgbToLinear(parseInt(hex.slice(i, i + 2), 16) / 255)) as Vec3

export const tintOf = (spec: Pick<HairSpec, 'color' | 'tips' | 'highlights' | 'grey'>): Tint => ({
  color: spec.color && hexToLinear(spec.color),
  tips: spec.tips && hexToLinear(spec.tips),
  highlights: spec.highlights,
  grey: spec.grey,
})

const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const fract = (v: number) => v - Math.floor(v)

/** Mean brightness of strands, the reference for their variation. */
export function meanLight(colors: Uint8Array): number {
  let sum = 0
  for (let i = 0; i < colors.length; i += 3) sum += lum(colors[i], colors[i + 1], colors[i + 2])
  return Math.max(0.002, sum / 255 / Math.max(1, colors.length / 3))
}

/** Colours as the view shows them, for files that leave the app. */
export function tintStrands(strands: Strands, tint: Tint): Uint8Array {
  const { count, points, colors } = strands
  const out = new Uint8Array(colors.length)
  const mean = meanLight(colors)
  const c: Vec3 = [0, 0, 0]
  for (let s = 0; s < count; s++) {
    const own = hash(s * 13 + 3)
    const lock = fract(own * 57.31)
    const silver = fract(own * 91.17) < tint.grey ? 1 : tint.grey * 0.25
    for (let i = 0; i < points; i++) {
      const o = (s * points + i) * 3
      const t = i / (points - 1)
      for (let k = 0; k < 3; k++) c[k] = colors[o + k] / 255
      const vary = clamp(Math.max(0.02, lum(c[0], c[1], c[2]) / mean) ** 0.75, 0.25, 3)
      const end = tint.tips ? smoothstep(0.35, 0.95, t + (own - 0.5) * 0.25) : 0
      for (let k = 0; k < 3; k++) {
        const body = tint.color ? tint.color[k] * vary : c[k]
        c[k] = body + ((tint.tips?.[k] ?? 0) * vary - body) * end
      }
      if (lock < tint.highlights * 0.6) {
        const bright = Math.max(0.004, lum(c[0], c[1], c[2]))
        const lift = Math.min(0.62, bright * 3.2 + 0.07)
        const k = 0.85 * smoothstep(0.02, 0.3, t)
        const warm = [1.05, 1, 0.86]
        for (let j = 0; j < 3; j++) c[j] += ((c[j] / bright) * warm[j] * lift - c[j]) * k
      }
      const white = 0.7 + 0.4 * lock
      for (let k = 0; k < 3; k++) out[o + k] = Math.round(255 * clamp(c[k] + ((k === 2 ? 0.51 : 0.5) * white - c[k]) * silver, 0, 1))
    }
  }
  return out
}
