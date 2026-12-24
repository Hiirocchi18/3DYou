import { describe, expect, it } from 'vitest'
import { fitHat, skullMap } from '@/fit/hat'
import { above, beanie, madeUpHead, MIDDLE, photoOf, rings } from './hatted'

const radiusOf = (p: number[]) => Math.hypot(p[0] - MIDDLE[0], p[1] - MIDDLE[1], p[2] - MIDDLE[2])

describe('the shape of a hat', () => {
  it('knows the skull in every direction', () => {
    const skull = skullMap(madeUpHead())
    for (const [a, e] of [[0, 0], [1.5, 0.4], [3.1, 0.8], [4.5, -0.3]]) {
      const p = above(a, e, 0)
      const r = radiusOf(p)
      expect(Math.abs(skull([(p[0] - MIDDLE[0]) / r, (p[1] - MIDDLE[1]) / r, (p[2] - MIDDLE[2]) / r]) - r)).toBeLessThan(0.0035)
    }
  })

  it('finds a drawn beanie again', () => {
    const shape = fitHat(madeUpHead(), photoOf([beanie()]))!
    expect(shape.kind).toBe('knit')
    expect(shape.miss).toBeLessThan(2)
    // the outline from ear to ear over the top
    for (const [a, e] of [[Math.PI / 2, 0.6], [Math.PI / 2, 1.1], [-Math.PI / 2, 0.6], [0, 1.5]]) {
      const p = above(a, e, 0.012 + 0.012 * ((e - 0.12) / (Math.PI / 2 - 0.12)))
      expect(Math.abs(shape.under(p[0], p[1], p[2]).radius - radiusOf(p)), `${a} ${e}`).toBeLessThan(0.005)
    }
    // and the edge over the forehead
    const low = above(0, 0.15, 0.012)
    const high = above(0, 0.3, 0.012)
    expect(shape.under(low[0], low[1], low[2]).inside).toBe(false)
    expect(shape.under(high[0], high[1], high[2]).inside).toBe(true)
  })

  it('gives a hat its brim', () => {
    const crown = rings(20, (a, t) => above(a, 0.3 * (1 - t) + (Math.PI / 2) * t, 0.012))
    const brim = rings(6, (a, t) => {
      const [x, y, z] = above(a, 0.3, 0.012)
      return [x + Math.sin(a) * 0.075 * t, y + 0.01 * t, z + Math.cos(a) * 0.075 * t]
    })
    const shape = fitHat(madeUpHead(), photoOf([crown, brim]))!
    expect(shape.kind).toBe('brim')
    expect(shape.miss).toBeLessThan(3)
    const over = shape.sheets.find((s) => s.part === 'over')!
    const wide = Math.max(...Array.from({ length: over.positions.length / 3 }, (_, i) => Math.abs(over.positions[i * 3])))
    expect(Math.abs(wide - Math.max(...Array.from({ length: brim.points.length / 3 }, (_, i) => Math.abs(brim.points[i * 3]))))).toBeLessThan(0.012)
  })

  it('never goes into the head', () => {
    const shape = fitHat(madeUpHead(), photoOf([beanie()]))!
    const { positions } = shape.sheets[0]
    for (let i = 0; i < positions.length; i += 3) {
      const { radius, skull } = shape.under(positions[i], positions[i + 1], positions[i + 2])
      expect(radius).toBeGreaterThan(skull)
    }
  })
})
