import { existsSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BodyField } from '@/hair/field'
import { groom, PLAIN } from '@/hair/groom'
import { hairLevels, ON_TOP } from '@/hair/skin'
import { POINTS, strandLength } from '@/hair/strands'
import { tintStrands } from '@/hair/tint'
import { bed, BODIES, bodyOf, buried, HAIR_STYLES, model, rooted, scalp, styleStrands } from './setup'

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length
const lengths = (points: Float32Array, count: number) => {
  const flat = new Float32Array(count * POINTS * 3)
  for (let i = 0; i < count * POINTS; i++) flat.set(points.subarray(i * 4, i * 4 + 3), i * 3)
  return Array.from({ length: count }, (_, s) => strandLength(flat, POINTS, s))
}

describe('hair catalogue', () => {
  it('has unique ids, the default style and a file for everything it names', () => {
    expect(new Set(HAIR_STYLES.map((s) => s.id)).size).toBe(HAIR_STYLES.length)
    expect(HAIR_STYLES.some((s) => s.id === 'short-crop')).toBe(true)
    for (const s of HAIR_STYLES) {
      for (const path of [s.pack, s.thumbnail]) if (path) expect(existsSync(`public/${path}`), path).toBe(true)
      if (s.pack) expect(statSync(`public/${s.pack}`).size).toBeLessThan(250_000)
      if (s.thumbnail) expect(statSync(`public/${s.thumbnail}`).size).toBeLessThan(20_000)
    }
  })

  it.each(HAIR_STYLES.map((s) => s.id))('%s starts in the skin and stays out of the head', async (id) => {
    const s = await styleStrands(id)
    const { field } = bed
    expect(s.count).toBeGreaterThan(300)
    expect(s.points).toBe(POINTS)
    expect(s.positions.every(Number.isFinite)).toBe(true)
    // loose hairs along braids and locs start on the braid
    expect(rooted(s, field)).toBeGreaterThan(id === 'box-braids' || id === 'locs' ? 0.15 : 0.98)
    expect(buried(s.positions, field, 0.004)).toBeLessThan(0.01)
  })
})

describe('grooming', () => {
  it.each(Object.entries(BODIES))('fits the %s body', async (_, macros) => {
    const body = bodyOf(macros)
    const field = BodyField.build(model, body)
    for (const id of ['short-crop', 'french-bob', 'long-wavy']) {
      const strands = await styleStrands(id)
      const hair = groom(model, { strands, from: scalp.average, to: body, shape: PLAIN, field, moves: true, coat: true })
      const positions = new Float32Array(hair.count * POINTS * 3)
      for (let i = 0; i < hair.count * POINTS; i++) positions.set(hair.points.subarray(i * 4, i * 4 + 3), i * 3)
      expect(rooted({ count: hair.count, points: POINTS, positions }, field), id).toBeGreaterThan(0.97)
      // loose hair may sink a centimetre into the shoulders, because the view draws it further than that towards the camera
      const { head } = hairLevels(model, body)
      const above = positions.filter((_, i) => positions[i - (i % 3) + 1] > head)
      expect(buried(above, field, 0.003), id).toBeLessThan(0.01)
      expect(buried(positions, field, 0.012), id).toBeLessThan(0.01)
      expect(ON_TOP).toBeGreaterThan(0.012)
    }
  })

  it('makes hair longer and shorter', async () => {
    const strands = await styleStrands('french-bob')
    const { field } = bed
    const of = (length: number) => {
      const hair = groom(model, { strands, from: scalp.average, to: scalp.average, shape: { ...PLAIN, length }, field, moves: false, coat: false })
      return mean(lengths(hair.points, hair.count))
    }
    const [short, own, long] = [of(-0.6), of(0), of(0.6)]
    expect(short).toBeLessThan(own * 0.85)
    expect(long).toBeGreaterThan(own * 1.15)
  })

  it('keeps the difference between strands when the colour changes', async () => {
    const strands = await styleStrands('pixie')
    const out = tintStrands(strands, { color: [0.02, 0.05, 0.3], tips: null, highlights: 0, grey: 0 })
    const blue: number[] = []
    let [r, b] = [0, 0]
    for (let s = 0; s < strands.count; s += 5) {
      const o = (s * POINTS + 8) * 3
      blue.push(out[o + 2])
      r += out[o]
      b += out[o + 2]
    }
    expect(b).toBeGreaterThan(r * 3)
    const m = mean(blue)
    expect(Math.sqrt(mean(blue.map((v) => (v - m) ** 2))) / m).toBeGreaterThan(0.08)
  })

  it('grows the same hair every time', async () => {
    const [a, b] = [await styleStrands('short-curls'), await styleStrands('short-curls')]
    expect(a.count).toBe(b.count)
    expect(a.positions.every((v, i) => v === b.positions[i])).toBe(true)
  })
})
