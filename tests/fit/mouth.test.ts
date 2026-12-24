import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, SKIN_VERTS, VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { lipGaps, lipsOf, LOWER_ROW, teethOf, UPPER_ROW } from '@/body/mouth'
import { settleMouth } from '@/fit/mouth'
import type { MouthLook } from '@/photo/teeth'
import { BODIES, loadBody } from '../render/setup'

let model: BodyModel
let rest: Float32Array
let nose: number
beforeAll(async () => {
  model = await loadBody()
  rest = model.shape(averageShape()).slice()
  nose = model.faceIds[2 * 3]
})

const plus = (a: Float32Array, b: Float32Array) => a.map((v, i) => v + b[i])
const settle = (residual: Float32Array, expression: Expression, look: MouthLook | null, tilt = 0) => {
  const before = model.express(plus(rest, residual), expression)
  const next = settleMouth({ model, rest, residual, expression, look, nose, tilt })
  const neutral = plus(rest, residual)
  return { before, next, neutral, photo: model.express(neutral.slice(), next) }
}
/** Edges of both rows in a photo, and how far forward they stand. */
const teethIn = (neutral: Float32Array, photo: Float32Array) => {
  const { upper, lower } = teethOf(neutral)
  const moved = (v: number, c: number) => photo[v * 3 + c] - neutral[v * 3 + c]
  return {
    upper: upper.edge + moved(UPPER_ROW.edge, 1), upperFront: upper.front + moved(UPPER_ROW.edge, 2),
    lower: lower.edge + moved(LOWER_ROW.edge, 1), lowerFront: lower.front + moved(LOWER_ROW.edge, 2),
  }
}
/** A mouth that is open by so many metres, all of it in the shape of the face. */
const parted = (by: number) => {
  const { side, share } = lipsOf(model)
  const residual = new Float32Array(VERTS * 3)
  for (let v = 0; v < SKIN_VERTS; v++) residual[v * 3 + 1] = (side[v] * share[v] * by) / 2
  return residual
}
const seen = (upper: number, lower: number): MouthLook => ({ upper, lower, teeth: null, dark: null, gap: 10 })

describe('the lips of the base mesh', () => {
  it('are crossed by lines from one corner to the other', () => {
    const { columns, side, share } = lipsOf(model)
    expect(columns.length).toBe(15)
    columns.forEach(({ x }, i) => i && expect(x).toBeGreaterThan(columns[i - 1].x))
    for (const { upper, lower } of columns) expect(rest[upper[0] * 3 + 1]).toBeGreaterThan(rest[lower[0] * 3 + 1])
    expect(side.filter((s) => s > 0).length).toBeGreaterThan(100)
    expect(Math.max(...share)).toBe(1)
  })
})

describe('a mouth from a photo', () => {
  it('that is closed stays closed, seen from above and from below', () => {
    const { neutral, photo, next } = settle(parted(0.002), { mouthSmileLeft: 0.3, mouthSmileRight: 0.3, jawOpen: 0.04 }, null)
    for (const p of [neutral, photo]) for (const gap of lipGaps(model, p)) expect(gap).toBeLessThan(0.0003)
    expect(next.mouthSmileLeft).toBe(0.3)
  })

  it('that is open is closed at rest, and looks the same in the photo', () => {
    const { before, neutral, photo, next } = settle(parted(0.004), { jawOpen: 0.15, mouthSmileLeft: 0.4, mouthSmileRight: 0.4 }, seen(0.4, 0))
    for (const gap of lipGaps(model, neutral)) expect(gap).toBeLessThan(0.0003)
    const middle = (p: Float32Array) => lipGaps(model, p, [0])[7]
    expect(middle(before)).toBeGreaterThan(0.006)
    expect(Math.abs(middle(photo) - middle(before))).toBeLessThan(0.0015)
    expect(next.mouthSmileLeft).toBe(0.4)
    // cheeks, chin and nose do not move
    let most = 0
    for (let v = 0; v < SKIN_VERTS; v++) if (!lipsOf(model).side[v]) for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(photo[v * 3 + c] - before[v * 3 + c]))
    expect(most).toBeLessThan(0.0005)
  })

  it('has its teeth where they were seen', () => {
    const { neutral, photo } = settle(parted(0.004), { jawOpen: 0.25 }, seen(0.5, 0.3))
    const { columns } = lipsOf(model)
    const { upper, lower } = columns[7]
    const [top, bottom] = [Math.min(...upper.map((v) => photo[v * 3 + 1])), Math.max(...lower.map((v) => photo[v * 3 + 1]))]
    const teeth = teethIn(neutral, photo)
    expect((top - teeth.upper) / (top - bottom)).toBeGreaterThan(0.35)
    expect((top - teeth.upper) / (top - bottom)).toBeLessThan(0.65)
    expect((teeth.lower - bottom) / (top - bottom)).toBeGreaterThan(0.15)
    expect((teeth.lower - bottom) / (top - bottom)).toBeLessThan(0.45)
    expect(teeth.upper).toBeGreaterThan(teeth.lower)
  })

  it('has them where they were seen from below and from above as well', () => {
    const { upper, lower } = lipsOf(model).columns[7]
    for (const tilt of [-0.2, 0.2]) {
      const { neutral, photo } = settle(parted(0.004), { jawOpen: 0.25 }, seen(0.5, 0.3), tilt)
      const look = (v: number) => photo[v * 3 + 1] + tilt * photo[v * 3 + 2]
      const [top, bottom] = [Math.min(...upper.map(look)), Math.max(...lower.map(look))]
      const edges = teethIn(neutral, photo)
      const [above, below] = [edges.upper + tilt * edges.upperFront, edges.lower + tilt * edges.lowerFront]
      expect(Math.abs((top - above) / (top - bottom) - 0.5)).toBeLessThan(0.15)
      expect(Math.abs((below - bottom) / (top - bottom) - 0.3)).toBeLessThan(0.15)
    }
  })

  it('has teeth of a natural size, whatever the size of its jaws and however far its teeth were moved', () => {
    const sizes = Object.values(BODIES).map((shape) => teethOf(model.shape(shape)).size)
    for (const size of sizes) expect(Math.abs(size - 1)).toBeLessThan(0.09)
    const usual = teethOf(rest)
    for (const upper of [0.1, 0.9]) {
      const { neutral } = settle(parted(0.004), { jawOpen: 0.3 }, seen(upper, 0))
      expect(teethOf(neutral).size).toBeCloseTo(usual.size, 3)
    }
  })

  it('that is closed keeps its teeth in the same place however the camera looks at it', () => {
    const at = [-0.2, 0, 0.2].map((tilt) => teethOf(settle(parted(0.002), { jawOpen: 0.04 }, null, tilt).neutral).upper.edge)
    expect(at[1]).toBeCloseTo(at[0], 6)
    expect(at[1]).toBeCloseTo(at[2], 6)
  })
})
