import { beforeAll, describe, expect, it } from 'vitest'
import type { BodyModel } from '@/body/BodyModel'
import { lipsOf } from '@/body/mouth'
import type { Pack } from '@/core/pack'
import type { Vec3 } from '@/core/vec'
import { BodySurface } from '@/render/BodySurface'
import type { HeadPackData } from '@/render/headPack'
import { LidCurves } from '@/render/lids'
import { Teeth } from '@/render/Teeth'
import { BODIES, loadBody, loadHead } from './setup'

let model: BodyModel
let head: Pack<HeadPackData>
beforeAll(async () => {
  ;[model, head] = await Promise.all([loadBody(), loadHead()])
})

const extent = (p: ArrayLike<number>, axis: number) => {
  let low = Infinity
  let high = -Infinity
  for (let i = axis; i < p.length; i += 3) {
    low = Math.min(low, p[i])
    high = Math.max(high, p[i])
  }
  return high - low
}

describe('eyelids', () => {
  it('leave no gap to the eyeball for any body, open or closed', () => {
    const s = new BodySurface(model)
    const lids = new LidCurves(head, s.points)
    const at: Vec3 = [0, 0, 0]
    for (const [name, shape] of Object.entries(BODIES))
      for (const expression of [{}, { eyeBlinkLeft: 1, eyeBlinkRight: 1 }, { eyeWideLeft: 1, eyeWideRight: 1 }]) {
        s.setShape(shape, null, expression)
        for (const side of [0, 1]) {
          const list = model.jointVertices[side ? 'eye_r' : 'eye_l']
          const centre = [0, 1, 2].map((c) => list.reduce((sum: number, v: number) => sum + s.rest[v * 3 + c], 0) / list.length)
          let radius = 0
          const first = side ? 14670 : 14598
          for (let v = first; v < first + 72; v++) radius += Math.hypot(...centre.map((c, k) => s.rest[v * 3 + k] - c)) / 72
          const height = (ring: number, i: number) => {
            lids.onLid(side, ring, i / 48, at)
            return Math.hypot(at[0] - centre[0], at[1] - centre[1], at[2] - centre[2]) - radius
          }
          for (let i = 0; i < 48; i++) {
            // the inner edge goes in behind the surface of the ball, the rim lies on it
            expect(height(0, i), `${name} ${side} ${i}`).toBeLessThan(0)
            expect(height(1.75, i), `${name} ${side} ${i}`).toBeGreaterThan(-0.0012)
            expect(height(1.75, i), `${name} ${side} ${i}`).toBeLessThan(0.004)
          }
        }
      }
  })

  it('are walked in even steps', () => {
    const s = new BodySurface(model)
    s.setShape(BODIES.average, null, {})
    const lids = new LidCurves(head, s.points)
    lids.measure()
    const a: Vec3 = [0, 0, 0]
    const b: Vec3 = [0, 0, 0]
    for (const lower of [0, 1] as const) {
      const steps = Array.from({ length: 10 }, (_, i) => {
        lids.onLid(0, 3, lids.along(0, lower, i / 10), a)
        lids.onLid(0, 3, lids.along(0, lower, (i + 1) / 10), b)
        return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
      })
      expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.6)
    }
  })
})

describe('teeth', () => {
  it('stand right behind the lips, and never come through the skin', () => {
    const teeth = new Teeth(head, model)
    const positions = teeth.geometry.attributes.position.array
    const crown = head.arrays['teeth.tint'] as Uint8Array
    const middle = lipsOf(model).columns[7].upper
    for (const shape of Object.values(BODIES)) {
      const rest = model.shape(shape).slice()
      teeth.setBody(rest)
      teeth.place(rest)
      let front = -Infinity
      for (let i = 0; i < positions.length; i += 3) if (crown[(i / 3) * 4 + 3]) front = Math.max(front, positions[i + 2])
      const [face, back] = [Math.max(...middle.map((v) => rest[v * 3 + 2])), rest[middle[4] * 3 + 2]]
      expect(back - front).toBeGreaterThan(0)
      expect(back - front).toBeLessThan(0.002)
      expect(face - front).toBeGreaterThan(0.004)
    }
  })

  it('keep their size when the jaw opens and grow with the head only', () => {
    const s = new BodySurface(model)
    const teeth = new Teeth(head, model)
    const positions = teeth.geometry.attributes.position.array
    const widths: number[] = []
    for (const shape of Object.values(BODIES)) {
      s.setShape(shape, null, {})
      teeth.setBody(s.rest)
      teeth.place(s.live)
      const width = extent(positions, 0)
      const closed = positions.slice()
      s.express({ jawOpen: 1 })
      teeth.place(s.live)
      expect(extent(positions, 0)).toBeCloseTo(width, 3)
      let most = 0
      let least = 1
      for (let i = 1; i < closed.length; i += 3) {
        most = Math.max(most, closed[i] - positions[i])
        least = Math.min(least, closed[i] - positions[i])
      }
      // the lower row falls by about as much as the chin, the upper one stays
      expect(most).toBeGreaterThan(0.02)
      expect(most).toBeLessThan(0.034)
      expect(least).toBeCloseTo(0, 4)
      const [left, right] = [model.jointVertices.eye_l, model.jointVertices.eye_r].map((list) => list.reduce((sum: number, v: number) => sum + s.rest[v * 3], 0) / list.length)
      widths.push(width / (left - right))
    }
    // measured against the distance between the eyes
    expect(Math.max(...widths) / Math.min(...widths)).toBeLessThan(1.3)
  })
})
