/**
 * The foot inside a shoe. The surface fit takes the outline of the shoe for that of the foot, and a real shoe presses on
 * the foot anyway. So the skin gets back its plain shape and is then moved inwards until it has room in the shoe.
 */
import type { BodyModel } from '@/body/BodyModel'
import { BONES, SIDES, type Rig } from '@/body/skeleton'
import { closestOnTriangle, skinPositions, vertexNormals } from '@/core/mesh'
import { smoothstep } from '@/core/linalg'
import type { FeetFit } from './feet'
import { unpose } from './patch'
import { facesOf, shapeShoe } from './shoe'
import { fromShoe, intoShoe, lastOf } from './shoePose'

/** Leather between skin and outside. */
const LEATHER = 0.004
/** Heights at rest between which the plain shape gives way to the measured one. */
const LOW = 0.07
const HIGH = 0.13

/** Changes the part of `residual` that belongs to the feet. `rest` is the body without it. */
export function shodFeet(model: Pick<BodyModel, 'skinBones' | 'skinWeights'>, rig: Rig, rest: Float32Array, residual: Float32Array, { plan, feet }: FeetFit, skinVertices: number): void {
  for (const side of SIDES) {
    const found = feet[side]
    if (!found) continue
    const mine: number[] = []
    for (let v = 0; v < skinVertices; v++) {
      const name = BONES[model.skinBones[v * 4]] ?? ''
      if ((name === `foot_${side}` || name === `ball_${side}` || name === `calf_${side}`) && rest[v * 3 + 1] < 0.2) mine.push(v)
    }
    for (const v of mine) {
      const keep = smoothstep(LOW, HIGH, rest[v * 3 + 1])
      for (let k = 0; k < 3; k++) residual[v * 3 + k] *= keep
    }
    const last = lastOf(rig, plan, found.form)
    const shape = shapeShoe(plan, found.form, { columns: 40, upper: 12 })
    const bones = Uint16Array.from({ length: mine.length * 4 }, (_, i) => model.skinBones[mine[i >> 2] * 4 + (i & 3)])
    const weights = Float32Array.from({ length: mine.length * 4 }, (_, i) => model.skinWeights[mine[i >> 2] * 4 + (i & 3)])
    const start = Float32Array.from({ length: mine.length * 3 }, (_, i) => rest[mine[(i / 3) | 0] * 3 + (i % 3)] + residual[mine[(i / 3) | 0] * 3 + (i % 3)])
    const points = intoShoe(last, skinPositions(start, bones, weights, last.matrices))
    squeeze(points, shape.sheets.filter((s) => s.id === 'upper' || s.id === 'ground'))
    for (let i = 0; i < points.length; i += 3) points.set(fromShoe(last.form, [points[i], points[i + 1], points[i + 2]]), i)
    unpose(points, bones, weights, last.matrices).forEach((x, i) => {
      const at = mine[(i / 3) | 0] * 3 + (i % 3)
      residual[at] = x - rest[at]
    })
  }
}

/** Moves points inside, away from the sheets by the thickness of the leather. */
function squeeze(points: Float32Array, sheets: { id: string; columns: number; rows: number; points: Float32Array }[]): void {
  const walls = sheets.map((sheet) => {
    const faces = facesOf(sheet, 0, sheet.id === 'upper')
    return { p: sheet.points, n: vertexNormals(sheet.points, faces), faces, high: sheet.id === 'upper' ? Math.max(...sheet.points.filter((_, i) => i % 3 === 1)) : Infinity }
  })
  const bary = [0, 0, 0]
  for (let i = 0; i < points.length; i += 3)
    for (let round = 0; round < 3; round++) {
      let near = Infinity
      const push = [0, 0, 0]
      for (const { p, n, faces, high } of walls) {
        if (points[i + 1] > high) continue
        for (let t = 0; t < faces.length; t += 3) {
          const [a, b, c] = [faces[t] * 3, faces[t + 1] * 3, faces[t + 2] * 3]
          const d = closestOnTriangle(points[i], points[i + 1], points[i + 2], p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2], bary)
          if (d >= near) continue
          near = d
          const [q, m] = [p, n].map((s) => [0, 1, 2].map((k) => bary[0] * s[a + k] + bary[1] * s[b + k] + bary[2] * s[c + k]))
          const depth = m.reduce((sum, x, k) => sum + x * (q[k] - points[i + k]), 0)
          for (let k = 0; k < 3; k++) push[k] = depth < LEATHER && near < 0.03 ** 2 ? -m[k] * (LEATHER - depth) : 0
        }
      }
      if (!push.some((x) => x !== 0)) break
      for (let k = 0; k < 3; k++) points[i + k] += push[k]
    }
}
