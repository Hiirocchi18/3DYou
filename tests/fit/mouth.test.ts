import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, SKIN_VERTS, VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { lipGaps, lipsOf, LOWER_ROW, teethOf, UPPER_ROW } from '@/body/mouth'
import { partLips, settleMouth } from '@/fit/mouth'
import { skinPositions } from '@/core/mesh'
import { projectPoints } from '@/core/raster'
import type { MouthLook } from '@/photo/teeth'
import type { FaceResult } from '@/photo/types'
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

  it('hides teeth that the photo does not show', () => {
    const { upper, lower } = lipsOf(model).columns[7]
    for (const [share, jawOpen] of [[0, 0.02], [0, 0.2], [0.4, 0.1]]) {
      const { neutral, photo, before, next } = settle(parted(0.004), { jawOpen }, seen(share, 0))
      const [top, bottom] = [Math.min(...upper.map((v) => photo[v * 3 + 1])), Math.max(...lower.map((v) => photo[v * 3 + 1]))]
      const teeth = teethIn(neutral, photo)
      // no lower tooth looks over the lip, not even below the edge of the upper teeth
      expect(teeth.lower).toBeLessThan(bottom)
      expect((top - teeth.upper) / (top - bottom)).toBeLessThan(share + 0.25)
      // the jaw hangs a little, and the lips are where they were
      expect(next.jawOpen).toBeLessThan(0.5)
      expect(Math.abs(lipGaps(model, photo, [0])[7] - lipGaps(model, before, [0])[7])).toBeLessThan(0.0015)
      for (const gap of lipGaps(model, neutral)) expect(gap).toBeLessThan(0.0003)
    }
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

describe('the edges of parted lips', () => {
  const camera = { width: 1200, height: 1600, focal: 3000, cx: 600, cy: 800 }
  /** Everybody stands three metres before the camera, whose space begins at its lens. */
  const matrices = () => {
    const out = new Float32Array(60 * 16)
    for (let b = 0; b < 60; b++) for (let c = 0; c < 4; c++) out[b * 16 + c * 5] = 1
    for (let b = 0; b < 60; b++) out.set([0, -1.6, -3], b * 16 + 12)
    return out
  }
  const RINGS = { upper: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], lower: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308] }
  /** Heights in the picture of the lower edge of the upper lip and of the upper edge of the lower one, column by column. */
  const edges = (residual: Float32Array, expression: Expression) => {
    const view = projectPoints(camera, skinPositions(model.express(plus(rest, residual), expression), model.skinBones, model.skinWeights, matrices()))
    const at = (list: number[], pick: (...y: number[]) => number) => pick(...list.map((v) => view[v * 3 + 1]))
    return lipsOf(model).columns.map(({ upper, lower }) => ({ x: view[upper[2] * 3], top: at(upper, Math.max), bottom: at(lower, Math.min) }))
  }

  it('go where the photo shows them, and stay there when the lips are closed at rest', () => {
    const smile: Expression = { mouthSmileLeft: 0.6, mouthSmileRight: 0.6, mouthUpperUpLeft: 0.6, mouthUpperUpRight: 0.6, mouthLowerDownLeft: 0.2, mouthLowerDownRight: 0.2 }
    const residual = new Float32Array(VERTS * 3)
    const before = edges(residual, smile)
    // the photo shows the mouth two pixels further open on both sides, except in its corners
    const points = new Float32Array(478 * 3)
    for (const [ids, sign, of] of [[RINGS.upper, -1, 'top'], [RINGS.lower, 1, 'bottom']] as const)
      ids.forEach((id, i) => {
        const t = (i / (ids.length - 1)) * (before.length - 1)
        const [a, b] = [before[Math.floor(t)], before[Math.min(before.length - 1, Math.floor(t) + 1)]]
        const mixed = (k: 'x' | 'top' | 'bottom') => a[k] + (b[k] - a[k]) * (t - Math.floor(t))
        points.set([mixed('x'), mixed(of) + sign * 2 * Math.min(1, i, ids.length - 1 - i), 0], id * 3)
      })
    const face = { points } as FaceResult
    const look: MouthLook = { ...seen(1, 0), gap: 9 }
    partLips({ model, rest, residual, expression: smile, face, camera, matrices: matrices(), head: 0, look })
    const middle = (list: ReturnType<typeof edges>) => list[list.length >> 1]
    const [was, now] = [middle(before), middle(edges(residual, smile))]
    expect(was.top - now.top).toBeCloseTo(2, 0)
    expect(now.bottom - was.bottom).toBeCloseTo(2, 0)
    const { next, neutral } = settle(residual, smile, look)
    for (const gap of lipGaps(model, neutral)) expect(gap).toBeLessThan(0.0003)
    const kept = middle(edges(residual, next))
    expect(kept.bottom - kept.top).toBeGreaterThan(now.bottom - now.top - 1.2)
  })

  it('stay as they are in a photo that is too small to tell', () => {
    const residual = parted(0.004)
    const before = residual.slice()
    partLips({ model, rest, residual, expression: {}, face: { points: new Float32Array(478 * 3) } as FaceResult, camera, matrices: matrices(), head: 0, look: { ...seen(1, 0), gap: 2.5 } })
    expect(residual).toEqual(before)
  })
})
