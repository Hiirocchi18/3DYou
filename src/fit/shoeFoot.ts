/**
 * The foot inside a shoe. The surface fit takes the outline of the shoe for that of the foot, and a real shoe presses on
 * the foot anyway. So the skin gets back its plain shape and is then moved inwards until it has room in the shoe.
 */
import type { BodyModel } from '@/body/BodyModel'
import { BONES, SIDES, type Rig } from '@/body/skeleton'
import { closestOnTriangle, skinPositions, vertexNormals } from '@/core/mesh'
import { smoothstep } from '@/core/linalg'
import { cross, dot, sub, unit, type Vec3 } from '@/core/vec'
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
    const walls = shape.sheets.filter((s) => s.id === 'upper' || s.id === 'ground')
    const thick = mine.map((v) => (v < skinVertices ? LEATHER + 0.001 : LEATHER))
    const free = points.slice()
    const near = neighbours(free)
    // neighbours move together, or toes that are pressed from all sides turn inside out
    for (let round = 0; round < 4; round++) {
      squeeze(points, thick, walls)
      share(points, free, near)
    }
    squeeze(points, thick, walls)
    unfold(points, free, facesAmong(model.tights, mine))
    // only clothes need an even surface, skin has to stay inside
    squeeze(points, mine.map((v) => (v < skinVertices ? LEATHER - 0.002 : -1)), shape.sheets.filter((s) => s.id !== 'block'))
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

/** Triangles of a list of quads whose corners all lie among the given vertices, as places in that list. */
function facesAmong(quads: ArrayLike<number>, mine: number[]): number[] {
  const place = new Map(mine.map((v, i) => [v, i]))
  const out: number[] = []
  for (let q = 0; q < quads.length; q += 4) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => place.get(quads[q + k]))
    if (a === undefined || b === undefined || c === undefined || d === undefined) continue
    out.push(a, b, c, a, c, d)
  }
  return out
}

/** Evens out the places where the surface was turned over. Clothes are laid outside of it, so it has to know where that is. */
function unfold(points: Float32Array, free: Float32Array, faces: number[]): void {
  const around = new Map<number, Set<number>>()
  for (let t = 0; t < faces.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const [a, b] = [faces[t + k], faces[t + ((k + 1) % 3)]]
      for (const [p, q] of [[a, b], [b, a]]) (around.get(p) ?? around.set(p, new Set()).get(p)!).add(q)
    }
  const normal = (p: Float32Array, t: number): Vec3 => {
    const [a, b, c] = [0, 1, 2].map((k): Vec3 => [p[faces[t + k] * 3], p[faces[t + k] * 3 + 1], p[faces[t + k] * 3 + 2]])
    return unit(cross(sub(b, a), sub(c, a)))
  }
  const before = Array.from({ length: faces.length / 3 }, (_, t) => normal(free, t * 3))
  for (let round = 0; round < 40; round++) {
    const turned = new Set<number>()
    // thin triangles at the toes point anywhere after they were pressed
    if (round < 4) for (const v of around.keys()) if (Math.hypot(...[0, 1, 2].map((k) => points[v * 3 + k] - free[v * 3 + k])) > 0.003) turned.add(v)
    before.forEach((n, t) => {
      if (dot(n, normal(points, t * 3)) < 0.3) for (let k = 0; k < 3; k++) for (const v of [faces[t * 3 + k], ...around.get(faces[t * 3 + k])!]) turned.add(v)
    })
    if (!turned.size) return
    const old = points.slice()
    for (const v of turned) {
      const list = [...around.get(v)!]
      for (let k = 0; k < 3; k++) points[v * 3 + k] = 0.4 * old[v * 3 + k] + (0.6 * list.reduce((sum, q) => sum + old[q * 3 + k], 0)) / list.length
    }
  }
}

/** Points within a few millimetres of each point. */
function neighbours(points: Float32Array): number[][] {
  const cell = 0.008
  const cells = new Map<string, number[]>()
  const key = (i: number, dx = 0, dy = 0, dz = 0) => `${Math.floor(points[i] / cell) + dx} ${Math.floor(points[i + 1] / cell) + dy} ${Math.floor(points[i + 2] / cell) + dz}`
  for (let i = 0; i < points.length; i += 3) cells.set(key(i), [...(cells.get(key(i)) ?? []), i])
  return Array.from({ length: points.length / 3 }, (_, n) => {
    const list: number[] = []
    for (let d = 0; d < 27; d++)
      for (const j of cells.get(key(n * 3, (d % 3) - 1, (((d / 3) | 0) % 3) - 1, ((d / 9) | 0) - 1)) ?? [])
        if ((points[j] - points[n * 3]) ** 2 + (points[j + 1] - points[n * 3 + 1]) ** 2 + (points[j + 2] - points[n * 3 + 2]) ** 2 < cell ** 2) list.push(j)
    return list
  })
}

/** Gives every point the mean way that the points around it went. */
function share(points: Float32Array, from: Float32Array, near: number[][]): void {
  const way = points.map((v, i) => v - from[i])
  near.forEach((list, n) => {
    for (let k = 0; k < 3; k++) points[n * 3 + k] = from[n * 3 + k] + list.reduce((sum, j) => sum + way[j + k], 0) / list.length
  })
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
