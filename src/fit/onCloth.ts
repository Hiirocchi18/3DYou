/**
 * Hands and bare forearms that the photo shows lie in front of the clothes. The body fit only knows the body below those, so
 * a hand on a thick coat ends up inside of it. Once the clothes are there, the arm comes forward as far as it has to, and
 * looks the same from the camera.
 */
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { BONE, BONES, TWISTS, type Rig, type Side, type WorldPose } from '@/body/skeleton'
import type { Plane } from '@/core/image'
import { levenbergMarquardt } from '@/core/linalg'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import { add, mul, qFromVector, qInv, qMul, qUnit, rotate, sub, type Quat, type Vec3 } from '@/core/vec'
import type { View } from '@/photo/types'
import { project } from './human'
import { viewCamera } from './surface'
import { hangsOn } from './tuck'

/** A layer of clothes in camera space, with the bones that it follows. */
export interface Layer {
  points: Float32Array
  triangles: ArrayLike<number>
  bones: ArrayLike<number>
  weights: ArrayLike<number>
}

export interface ClothedArm {
  model: BodyModel
  rig: Rig
  camera: PhotoCamera
  view: Pick<View, 'crop' | 'size' | 'classes'>
  /** The skin in camera space. */
  points: Float32Array
  clothes: Layer[]
}

/** Every so many points of the skin are asked where they lie. */
const EVERY = 7
/** Metres that a hand may sink into cloth, which gives way, and how far in front of it everything else has to be. */
const [SOFT, CLEAR] = [0.006, 0.002]
/** The least share of a hand that the photo has to show, and that has to be inside of the clothes. */
const [SHOWN, SUNK] = [0.4, 0.08]
/** Knobs of the arm: turn of the upper arm, bend and twist of the elbow, turn of the wrist. */
const SPREAD = [0.35, 0.35, 0.35, 0.4, 0.4, 0.3, 0.3, 0.3]

const nameOf = (bone: number) => BONES[bone] ?? TWISTS[bone - BONES.length][0]
const FORE = /^lowerarm/
const HAND = /^(hand|thumb|index|middle|ring|pinky)/
const ARM = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/

/** Camera depth (z, negative) of the nearest clothes per pixel, without the sleeve of this arm. NaN where there are none. */
function clothesBehind({ camera, view, clothes }: ClothedArm, side: Side): Plane {
  const { size } = view
  const cam = viewCamera(camera, view.crop, size)
  const own = [...BONES, ...TWISTS].map((_, i) => ARM.test(nameOf(i)) && nameOf(i).endsWith(`_${side}`))
  const nearest = new Float32Array(size * size)
  for (const { points, triangles, bones, weights } of clothes) {
    const sleeve = (v: number) => {
      let share = 0
      for (let k = 0; k < 4; k++) if (own[bones[v * 4 + k]]) share += weights[v * 4 + k]
      return share > 0.5
    }
    const kept: number[] = []
    for (let t = 0; t < triangles.length; t += 3) if (!sleeve(triangles[t]) && !sleeve(triangles[t + 1]) && !sleeve(triangles[t + 2])) kept.push(triangles[t], triangles[t + 1], triangles[t + 2])
    const { inverse } = renderDepth(projectPoints(cam, points), kept, size, size)
    for (let i = 0; i < nearest.length; i++) nearest[i] = Math.max(nearest[i], inverse.data[i])
  }
  return { width: size, height: size, data: nearest.map((v) => (v > 0 ? -1 / v : NaN)) }
}

/** Brings the arm forward where the photo shows it but the clothes hide it. Changes `world` in place, and says whether it did. */
export function armOnClothes(input: ClothedArm, world: WorldPose, side: Side): boolean {
  const { model, rig, camera, view, points } = input
  const { size, classes } = view
  const [shoulder, elbow, wrist] = ['upperarm', 'lowerarm', 'hand'].map((n) => BONE[`${n}_${side}`])
  const cam = viewCamera(camera, view.crop, size)
  const cloth = clothesBehind(input, side)
  const at = (u: number, v: number) => (u >= 1 && v >= 1 && u < size - 1 && v < size - 1 ? Math.floor(v) * size + Math.floor(u) : -1)
  const metre = cam.focal / -world.p[wrist][2]

  // places of the skin that the photo shows, fixed to the forearm or to the hand
  interface Place {
    bone: number
    local: Vec3
    /** How surely the photo shows skin there, and how far in front of the clothes it has to be. */
    seen: number
    gap: number
    at: [number, number]
  }
  const places: Place[] = []
  const hand = { all: 0, seen: 0, sunk: 0 }
  for (let v = 0; v < SKIN_VERTS; v += EVERY) {
    const name = nameOf(model.skinBones[v * 4])
    if (!name.endsWith(`_${side}`)) continue
    const [fore, onHand] = [FORE.test(name), HAND.test(name)]
    if (!fore && !onHand) continue
    const p: Vec3 = [points[v * 3], points[v * 3 + 1], points[v * 3 + 2]]
    const [x, y] = project(cam, p)
    const k = at(x, y)
    if (k < 0) continue
    const bone = fore ? elbow : wrist
    // a mark that lies a pixel beside the hand is still on it
    let seen = 0
    for (const [i, j] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) seen = Math.max(seen, classes.bodySkin.data[at(x + i, y + j)] ?? 0)
    if (onHand) {
      hand.all++
      if (seen > 0.5) hand.seen++
      if (seen > 0.5 && cloth.data[k] - p[2] > SOFT) hand.sunk++
    }
    places.push({ bone, local: rotate(qInv(world.q[bone]), sub(p, world.p[bone])), seen: seen > 0.5 ? seen : 0, gap: onHand ? -SOFT : CLEAR, at: [x, y] })
  }
  if (hand.all < 20 || hand.seen < SHOWN * hand.all || hand.sunk < SUNK * hand.seen) return false

  const upper = world.q[shoulder]
  const bend = qMul(qInv(upper), world.q[elbow])
  const turn = qMul(qInv(world.q[elbow]), world.q[wrist])
  const [elbowAt, wristAt] = [elbow, wrist].map((bone) => project(cam, world.p[bone]))
  const depths = [elbow, wrist].map((bone) => world.p[bone][2])
  const now = { q: new Map<number, Quat>(), p: new Map<number, Vec3>() }
  const place = (x: ArrayLike<number>) => {
    const s = qMul(upper, qFromVector([x[0], x[1], x[2]]))
    const e = qMul(s, qMul(bend, qFromVector([x[3], x[4], 0])))
    const h = qMul(e, qMul(turn, qFromVector([x[5], x[6], x[7]])))
    const pe = add(world.p[shoulder], rotate(s, rig.offset[elbow]))
    const pw = add(pe, rotate(e, rig.offset[wrist]))
    now.q.set(shoulder, s).set(elbow, e).set(wrist, h)
    now.p.set(shoulder, world.p[shoulder]).set(elbow, pe).set(wrist, pw)
  }
  // some places on the hand that keep where they are in the photo
  const steady = places.filter((p) => p.bone === wrist).filter((_, i, all) => i % Math.max(1, Math.floor(all.length / 12)) === 0)
  const count = SPREAD.length + 6 + steady.length * 2 + places.length
  const residuals = (x: Float64Array, out: Float64Array) => {
    place(x)
    let n = 0
    SPREAD.forEach((s, i) => (out[n++] = x[i] / s))
    for (const [k, [bone, [u0, v0], sigma]] of ([[elbow, elbowAt, 0.02], [wrist, wristAt, 0.006]] as const).entries()) {
      const p = now.p.get(bone)!
      const [u, v] = project(cam, p)
      out[n++] = (u - u0) / metre / sigma
      out[n++] = (v - v0) / metre / sigma
      out[n++] = (p[2] - depths[k]) / 0.15
    }
    const posed = ({ bone, local }: Place) => add(now.p.get(bone)!, rotate(now.q.get(bone)!, local))
    for (const spot of steady) {
      const [u, v] = project(cam, posed(spot))
      out[n++] = (u - spot.at[0]) / metre / 0.008
      out[n++] = (v - spot.at[1]) / metre / 0.008
    }
    const weight = Math.sqrt(60 / places.length)
    for (const spot of places) {
      const p = posed(spot)
      const k = spot.seen ? at(...project(cam, p)) : -1
      const behind = k < 0 ? NaN : cloth.data[k]
      out[n++] = Number.isNaN(behind) ? 0 : (weight * spot.seen * Math.max(0, behind + spot.gap - p[2])) / 0.006
    }
  }
  const limit = Float64Array.from(SPREAD, (s) => 2.5 * s)
  const { x } = levenbergMarquardt(residuals, new Float64Array(SPREAD.length), count, { steps: new Float64Array(SPREAD.length).fill(4e-3), lower: limit.map((v) => -v), upper: limit, maxIterations: 40, damping: 1e-2, tolerance: 1e-4 })
  place(x)
  const [q0, p0] = [world.q[wrist], world.p[wrist]]
  const [q1, p1] = [now.q.get(wrist)!, now.p.get(wrist)!]
  const by = qMul(q1, qInv(q0))
  for (let i = 0; i < BONES.length; i++)
    if (hangsOn(i, wrist)) {
      world.p[i] = add(p1, rotate(by, sub(world.p[i], p0)))
      world.q[i] = qUnit(qMul(by, world.q[i]))
    }
  for (const bone of [shoulder, elbow, wrist]) {
    world.q[bone] = qUnit(now.q.get(bone)!)
    world.p[bone] = mul(now.p.get(bone)!, 1)
  }
  return true
}
