import { describe, expect, it } from 'vitest'
import { groom, natural, ownFactor, PLAIN, dullness } from '@/hair/groom'
import { POINTS } from '@/hair/strands'
import { bed, model, scalp, styleStrands } from './setup'

const skin = Float32Array.from({ length: 56 * 16 }, (_, i) => (i % 16 % 5 ? 0 : 1))
const lightOf = (r: number, g: number, b: number) => Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? [r, g, b][i] * 3.5 : 0))

describe('own hue of photographed hair', () => {
  it('stays, except that a low sun does not make blond hair pink', async () => {
    const style = await styleStrands('french-bob')
    const hueOf = (color: number[], light: Float32Array) => {
      const strands = { ...style, colors: Uint8Array.from(style.colors, (_, i) => color[i % 3]) }
      const { hue } = groom(model, { strands, from: scalp.average, to: scalp.average, shape: PLAIN, field: bed.field, moves: false, coat: false, photo: true, sun: { light, skin } })
      return hue[0] / hue[1]
    }
    const pink = [140, 70, 38]
    expect(hueOf(pink, lightOf(1, 1, 1))).toBeCloseTo(2, 1)
    expect(hueOf(pink, lightOf(1.25, 1, 1))).toBeLessThan(1.7)
    // red hair is red in any light
    const red = [200, 50, 30]
    expect(hueOf(red, lightOf(1.25, 1, 1))).toBeCloseTo(4, 1)
  })
  it('takes the place of only a part of the hues of dyed hair, and is read where light falls on it', async () => {
    const style = await styleStrands('french-bob')
    const own = (colorOf: (strand: number) => number[]) => {
      const strands = { ...style, colors: Uint8Array.from(style.colors, (_, i) => colorOf(Math.floor(i / 3 / style.points))[i % 3]) }
      return groom(model, { strands, from: scalp.average, to: scalp.average, shape: PLAIN, field: bed.field, moves: false, coat: false, photo: true, sun: null })
    }
    const brown = own(() => [34, 22, 14])
    // linear colours: bright red, and a dull purple haze over its shades
    const red = own((s) => (s % 3 ? [150, 6, 10] : [16, 5, 13]))
    expect(red.even).toBeLessThan(brown.even * 0.6)
    expect(red.hue[0] / red.hue[2]).toBeGreaterThan(6)
  })
  it('is as light at the thin ends of blond hair, which a dark coat behind them darkens, as elsewhere', async () => {
    const style = await styleStrands('layers')
    const ends = (light: number, dark: number) => {
      const along = new Float32Array(style.positions.length / 3)
      for (let i = 1; i < along.length; i++) along[i] = i % style.points ? along[i - 1] + Math.hypot(...[0, 1, 2].map((c) => style.positions[i * 3 + c] - style.positions[i * 3 - 3 + c])) : 0
      const strands = { ...style, colors: Uint8Array.from(style.colors, (_, i) => (along[Math.floor(i / 3)] > 0.12 ? dark : light) * [1, 0.86, 0.68][i % 3]) }
      const { behind, colors, points } = groom(model, { strands, from: scalp.average, to: scalp.average, shape: PLAIN, field: bed.field, moves: false, coat: false, photo: true, sun: null })
      const own = (from: number, to: number) => {
        const all: number[] = []
        for (let i = 0; i < behind.length / 4; i++) if (points[i * 4 + 3] > from && points[i * 4 + 3] < to) all.push(ownFactor(behind[i * 4 + 3]) * (colors[i * 8 + 1] / 255) ** 2)
        return all.sort((a, b) => a - b)[all.length >> 1]
      }
      return own(0.24, 1) / own(0.03, 0.15)
    }
    expect(ends(120, 35)).toBeGreaterThan(0.6)
    // dark hair keeps the ends it has
    expect(ends(8, 3)).toBeLessThan(0.5)
  })
  it('is never khaki', () => {
    const khaki: [number, number, number] = [1.29, 0.95, 0.64]
    const ratio = (hue: number[]) => hue[0] / hue[1]
    expect(ratio(natural(khaki, 1))).toBeGreaterThan(1.55)
    expect(ratio(natural(khaki, 0))).toBeCloseTo(ratio(khaki), 5)
    // black hair stays black
    expect(ratio(natural([1.02, 1, 0.95], 1))).toBeLessThan(1.1)
    // and is not blue because it mirrors the sky, unless it was dyed blue
    const blue = (hue: number[]) => hue[2] / hue[1]
    expect(blue(natural([0.9, 1, 1.15], 1))).toBeLessThan(0.95)
    expect(blue(natural([0.66, 1, 1.12], 1))).toBeLessThan(0.95)
    expect(blue(natural([0.6, 1, 2.2], 1))).toBeCloseTo(2.2, 5)
  })
  it('has no sheen where it winds tightly or is clipped', () => {
    const points = (r: number, step = 0.002) => {
      const out = new Float32Array(POINTS * 4)
      let along = 0
      for (let i = 0; i < POINTS; i++) {
        const o = i * 4
        out.set([r * Math.cos(i * 1.25), -step * i, r * Math.sin(i * 1.25)], o)
        if (i) along += Math.hypot(out[o] - out[o - 4], out[o + 1] - out[o - 3], out[o + 2] - out[o - 2])
        out[o + 3] = along
      }
      return out
    }
    expect(dullness(points(0), 1)).toBe(0)
    expect(dullness(points(0.004), 1)).toBe(1)
    expect(dullness(points(0, 0.0002), 1)).toBe(1)
  })
})
