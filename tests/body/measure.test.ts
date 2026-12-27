import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { averageShape, BodyModel } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { readPack } from '@/core/pack'
import { measureBody } from '@/body/measure'
import { BONES, TWISTS } from '@/body/skeleton'

const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))

it('measures the average body like a tape would', () => {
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

it('measures a waist beside a wrist without the wrist', () => {
  const body = model.shape(averageShape())
  const joints = model.joints(body)
  const [hip, shoulder] = [joints.thigh_l[1], joints.upperarm_l[1]]
  // long arms: hands and forearms hang where the tape looks for the waist
  const lower = joints.hand_l[1] - (hip + (shoulder - hip) * 0.33)
  const inArm = [...BONES.map((name) => /^(lowerarm|hand|thumb|index|middle|ring|pinky)/.test(name)), ...TWISTS.map(([name]) => name.startsWith('lowerarm'))]
  const long = body.map((y, i) => {
    if (i % 3 !== 1) return y
    const v = (i / 3) | 0
    let w = 0
    for (let k = 0; k < 4; k++) if (inArm[model.skinBones[v * 4 + k]]) w += model.skinWeights[v * 4 + k]
    return y - w * lower
  })
  expect(measureBody(model, long).waist).toBeCloseTo(measureBody(model, body).waist, 3)
})
