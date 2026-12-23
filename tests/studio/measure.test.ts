import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { averageShape, BodyModel } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { readPack } from '@/core/pack'
import { measureBody } from '@/studio/measure'

it('measures the average body like a tape would', async () => {
  const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
  const m = measureBody(model, model.shape(averageShape()))
  const inside = (v: number, low: number, high: number) => {
    expect(v).toBeGreaterThan(low)
    expect(v).toBeLessThan(high)
  }
  inside(m.height, 1.55, 1.8)
  inside(m.chest, 0.78, 1.05)
  inside(m.waist, 0.6, 0.9)
  inside(m.hips, 0.85, 1.1)
  inside(m.insideLeg, 0.68, 0.88)
  inside(m.shoulders, 0.33, 0.48)

  const heavy = averageShape()
  heavy.macros.weight = 1
  const h = measureBody(model, model.shape(heavy))
  expect(h.waist).toBeGreaterThan(m.waist + 0.04)
  expect(h.height).toBeCloseTo(m.height, 1)
})
