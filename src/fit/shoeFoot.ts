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
import { facesOf, shapeShoe, toShoe, type FootForm } from './shoe'
import { fromShoe, intoShoe, lastOf } from './shoePose'

/** Leather and lining between skin and outside, with the two millimetres that clothes keep from the skin. */
const LEATHER = 0.0056
/** Heights at rest between which the plain shape gives way to the measured one. */
const LOW = 0.07
const HIGH = 0.13

/** Changes the part of `residual` that belongs to the feet. `rest` is the body without it. */
export function shodFeet(model: Pick<BodyModel, 'skinBones' | 'skinWeights' | 'tights'>, rig: Rig, rest: Float32Array, residual: Float32Array, { plan, feet }: FeetFit, skinVertices: number): void {
  // clothes are fitted to the surface of the tights, which lies around the feet as well
  const all = [...Array.from({ length: skinVertices }, (_, v) => v), ...new Set(model.tights)].filter((v, i) => i < skinVertices || v >= skinVertices)
  for (const side of SIDES) {
    const found = feet[side]
    if (!found) continue
    const mine: number[] = []
    for (const v of all) {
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
    resize(start, found.form, plan.size)
    const points = intoShoe(last, skinPositions(start, bones, weights, last.matrices))
    squeeze(points, mine.map((v) => (v < skinVertices ? LEATHER + 0.001 : LEATHER)), shape.sheets.filter((s) => s.id === 'upper' || s.id === 'ground'))
    for (let i = 0; i < points.length; i += 3) points.set(fromShoe(last.form, [points[i], points[i + 1], points[i + 2]]), i)
    unpose(points, bones, weights, last.matrices).forEach((x, i) => {
      const at = mine[(i / 3) | 0] * 3 + (i % 3)
      residual[at] = x - rest[at]
    })
  }
}

/** Makes a resting foot longer or shorter around its ankle, as `sized` does with its measures. */
function resize(points: Float32Array, form: FootForm, size: number): void {
  const [, height, depth] = form.ankle
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = toShoe(form, [points[i], points[i + 1], points[i + 2]])
    const k = 1 + (size - 1) * (1 - smoothstep(0.05, 0.12, y))
    points.set(fromShoe(form, [x, y < height ? height + (y - height) * size : y, depth + (z - depth) * k]), i)
  }
}

/** Moves points inside, away from the sheets by the given distances. */
function squeeze(points: Float32Array, thick: number[], sheets: { id: string; columns: number; rows: number; points: Float32Array }[]): void {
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
          for (let k = 0; k < 3; k++) push[k] = depth < thick[i / 3] && near < 0.03 ** 2 ? -m[k] * (thick[i / 3] - depth) : 0
        }
      }
      if (!push.some((x) => x !== 0)) break
      for (let k = 0; k < 3; k++) points[i + k] += push[k]
    }
}
