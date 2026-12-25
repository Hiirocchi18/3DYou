/**
 * Lays both feet exactly on the feet in the photo. The body fit knows a foot only from three points of the pose network.
 * Here a whole shoe is laid over the person's outline: how it stands, how its toes bend and what it is like (sole, heel,
 * toe) are solved together, for both feet at once, because the shoes of a pair are alike.
 */
import type { BodyModel } from '@/body/BodyModel'
import { BONE, BONES, reach, SIDES, skinMatrices, type Rig, type Side, type WorldPose } from '@/body/skeleton'
import { samplePlane, type Plane } from '@/core/image'
import { clamp, levenbergMarquardt, smoothstep } from '@/core/linalg'
import { skinPositions, vertexNormals } from '@/core/mesh'
import { projectPoints, rasterTriangles, type PhotoCamera } from '@/core/raster'
import { add, cross, dot, mul, qAxis, qBasis, qFromVector, qInv, qMul, qToVector, qUnit, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import type { View } from '@/photo/types'
import { levelFloor, lowest } from './ground'
import { dropOf, facesOf, footForm, shapeShoe, usualShoe, type FootForm, type Shape, type ShoePlan, type Stand } from './shoe'
import { viewCamera } from './surface'

export interface FeetInput {
  model: BodyModel
  /** Base vertices at rest, and the skeleton in camera space. */
  rest: Float32Array
  rig: Rig
  world: WorldPose
  camera: PhotoCamera
  view: View
  /** Outline of the person in the view. */
  mask: Plane
  /** Skin in camera space with its triangles: legs hide feet. */
  points: Float32Array
  triangles: ArrayLike<number>
  /** The person's upward direction in camera space. */
  up: Vec3
  /** How well the pose network saw the ankles, 0 to 1. */
  seen: Record<Side, number>
}

/** Where one shoe is: its own frame in camera space, and how far its toes are bent up. */
export interface Standing {
  /** Turn and place of the frame of the shoe (x to the avatar's left, y up, z to the toe) in camera space. */
  turn: Quat
  at: Vec3
  bend: number
}

export interface FeetFit {
  plan: ShoePlan
  feet: Record<Side, (Standing & { form: FootForm }) | null>
  /** The upward direction in camera space, now that both feet stand on one floor. */
  up: Vec3
  /** No shoes at all. */
  bare: boolean
  /** Share of wrong pixels before and after. */
  miss: [number, number]
}

/** Vertices of the skin, without the helper surfaces behind them. */
const SKIN = 13380
const LEG = /^(calf|foot|ball)_/
const X: Vec3 = [1, 0, 0]

/** Measures the resting feet of a body. */
export function formsOf(model: Pick<BodyModel, 'skinBones'>, rest: ArrayLike<number>, rig: Rig, skinVertices: number): Record<Side, FootForm | null> {
  const mine: Record<Side, number[]> = { l: [], r: [] }
  for (let v = 0; v < skinVertices; v++) {
    const name = BONES[model.skinBones[v * 4]] ?? ''
    if (LEG.test(name) && rest[v * 3 + 1] < 0.52) mine[name.endsWith('_l') ? 'l' : 'r'].push(v)
  }
  return { l: footForm('l', rest, mine.l, rig.joints), r: footForm('r', rest, mine.r, rig.joints) }
}

/** Share of a point that moves with the toes. */
export const toeShare = (stand: Pick<Stand, 'ball'>, z: number) => smoothstep(stand.ball - 0.034, stand.ball + 0.03, z)

/** Takes points in the frame of a left shoe to camera space. */
export function placeShoe(points: ArrayLike<number>, side: Side, stand: Pick<Stand, 'ball' | 'joint'>, { turn, at, bend }: Standing, out = new Float32Array(points.length)): Float32Array {
  const toes = qMul(turn, qAxis(X, -bend))
  const pivot: Vec3 = [0, stand.joint[1], stand.joint[2]]
  const m = side === 'l' ? 1 : -1
  const from = add(at, rotate(turn, pivot))
  const [a, b] = [columnsOf(turn), columnsOf(toes)]
  for (let i = 0; i < points.length; i += 3) {
    const w = toeShare(stand, points[i + 2])
    const [x, y, z] = [points[i] * m, points[i + 1] - pivot[1], points[i + 2] - pivot[2]]
    for (let c = 0; c < 3; c++) out[i + c] = from[c] + (1 - w) * (a[c] * x + a[c + 3] * y + a[c + 6] * z) + w * (b[c] * x + b[c + 3] * y + b[c + 6] * z)
  }
  return out
}

const columnsOf = (q: Quat) => [...rotate(q, [1, 0, 0]), ...rotate(q, [0, 1, 0]), ...rotate(q, [0, 0, 1])]

/** World rotations of the bones of a foot that stands in such a shoe. */
export function bonesOf(rig: Rig, form: FootForm, raise: number, { turn, bend }: Pick<Standing, 'turn' | 'bend'>): { foot: Quat; ball: Quat } {
  const back = qInv(form.turn)
  return {
    foot: qUnit(qMul(qMul(turn, qAxis(X, raise)), qMul(back, rig.rest[BONE[`foot_${form.side}`]]))),
    ball: qUnit(qMul(qMul(turn, qAxis(X, -bend)), qMul(back, rig.rest[BONE[`ball_${form.side}`]]))),
  }
}

/** The part of the picture around one foot. */
interface Window {
  side: Side
  x: number
  y: number
  width: number
  height: number
  /** 1 where the photo shows a foot for certain, and 1 where it tells anything at all. */
  target: Float32Array
  counts: Float32Array
  /** Which way the surface faces, as the network saw it. */
  normals: Float32Array
  sure: number
}

/** Below the ankle joint by this much begins what is certainly foot and not the hem of the trousers. */
const HEM = 0.035
/** So much of a foot has to be in the picture, in square metres, and so much when the pose network is not sure of it. */
const ENOUGH = 0.0045
const DOUBTED = 0.0063
/** Brightness up to which a pixel may be a deep shadow as well, 0 to 255, and how much less it then says. */
const BLACK = [14, 30] as const
const SHADE = 0.7
/** Size of a pixel while fitting, in metres. */
const GRAIN = 0.003
const ROUGH = { columns: 36, upper: 10 }

interface Knob {
  prior: number
  sigma: number
  low: number
  high: number
  step: number
}
const SHARED = 9
const EACH = 7
/** How far the first guess of the floor may be off once both feet tell where it is, and how exactly they stand on it, in metres. */
const TILT = 0.06
const ROLL_OF_FLOOR = 0.04
const LEVEL = 0.002

export function fitFeet(input: FeetInput): FeetFit | null {
  const { model, rest, rig, world, camera, view, up, seen } = input
  // a few millimetres per pixel are plenty for an outline, and quick to draw
  const full = viewCamera(camera, view.crop, view.size)
  const step = Math.max(1, (GRAIN * full.focal) / -world.p[BONE.foot_l][2])
  const cam = { ...full, width: Math.ceil(full.width / step), height: Math.ceil(full.height / step), focal: full.focal / step, cx: full.cx / step, cy: full.cy / step }
  const forms = formsOf(model, rest, rig, SKIN)
  const legs = legsIn(input, full)
  const windows: Window[] = []
  for (const side of SIDES) {
    const window = forms[side] && seen[side] > 0.12 ? windowOf(side, input, cam, step, legs) : null
    if (!window) continue
    // The pose network also places feet that are outside of the picture, and doubts those that cross. What counts is how
    // much of them can be seen.
    const area = window.sure * (-world.p[BONE[`foot_${side}`]][2] / cam.focal) ** 2
    if (area > (seen[side] > 0.35 ? ENOUGH : DOUBTED)) windows.push(window)
  }
  if (!windows.length) return null
  const sides = windows.map((w) => w.side)
  const starts = sides.map((side) => qMul(qMul(world.q[BONE[`foot_${side}`]], qInv(rig.rest[BONE[`foot_${side}`]])), forms[side]!.turn))
  const usual = usualShoe()
  const wide = sides.reduce((sum, s) => sum + forms[s]!.outer[2] - forms[s]!.inner[2], 0) / sides.length + 0.006
  const pixel = -world.p[BONE[`foot_${sides[0]}`]][2] / cam.focal
  const bare = windows.every((w) => skinShare(w, view, step) > 0.8)

  const right = unit([up[1], -up[0], 0])
  const ahead = cross(right, up)

  /** `apart` tells how much higher the left foot is than the right one, when that is known. */
  const attempt = (first: Partial<ShoePlan>, blurs: number[], from?: Float64Array, apart: number | null = null) => {
    const base: ShoePlan = { ...usual, ...first }
    const knobs: Knob[] = [
      { prior: usual.room, sigma: 0.007, low: 0.004, high: 0.036, step: 0.003 },
      { prior: wide, sigma: 0.005, low: 0.075, high: 0.125, step: 0.003 },
      { prior: 0.35, sigma: 0.35, low: 0, high: 1, step: 0.15 },
      { prior: usual.box, sigma: 0.005, low: 0.018, high: 0.042, step: 0.003 },
      { prior: 0.016, sigma: 0.009, low: 0.005, high: 0.05, step: 0.003 },
      base.block ? { prior: base.heel, sigma: 0.025, low: 0.006, high: 0.13, step: 0.004 } : { prior: 0.026, sigma: 0.01, low: 0.006, high: 0.06, step: 0.004 },
      // how the ground lies against the person's upward direction
      { prior: 0, sigma: 0.09, low: -0.4, high: 0.4, step: 0.02 },
      { prior: 0, sigma: 0.07, low: -0.4, high: 0.4, step: 0.02 },
      // length of the foot against the one the body fit gave it
      { prior: 1, sigma: 0.05, low: 0.78, high: 1.28, step: 0.015 },
    ]
    if (bare) knobs.slice(0, 6).forEach((k, i) => i !== 1 && Object.assign(k, { prior: [0.003, 0, 0.1, 0.02, 0.003, 0.003][i], sigma: 1e-3 }))
    const flat = Math.asin(clamp(dropOf(base) / 0.14, 0, 0.9))
    for (let i = 0; i < sides.length; i++)
      knobs.push(
        { prior: 0, sigma: 0.35, low: -1.2, high: 1.2, step: 0.02 },
        { prior: 0, sigma: 0.35, low: -1.4, high: 1.4, step: 0.02 },
        { prior: 0, sigma: 0.35, low: -1.1, high: 1.1, step: 0.02 },
        // whoever stands on a high heel stands on it: a foot on its toes looks alike, but leaves the heel in the air
        { prior: 0, sigma: base.block && base.heel > 0.06 ? 0.1 : 0.25, low: 0, high: 0.9, step: 0.03 },
        { prior: 0, sigma: 0.02, low: -0.06, high: 0.06, step: 0.003 },
        { prior: 0, sigma: 0.025, low: -0.06, high: 0.06, step: 0.003 },
        { prior: 0, sigma: 0.02, low: -0.05, high: 0.05, step: 0.006 },
      )
    if (apart !== null) {
      Object.assign(knobs[6], { sigma: TILT })
      Object.assign(knobs[7], { sigma: ROLL_OF_FLOOR })
      for (let i = 0; i < sides.length; i++) Object.assign(knobs[SHARED + i * EACH + 6], { sigma: 0.03, low: -0.12, high: 0.12 })
    }
    const floorOf = (x: ArrayLike<number>): Vec3 => unit(add(up, add(mul(ahead, x[6]), mul(right, x[7]))))
    const planOf = (x: ArrayLike<number>): ShoePlan => ({ ...base, room: x[0], width: x[1], toe: x[2], box: x[3], size: x[8], front: Math.min(x[4], x[5] + 0.004), heel: x[5] })
    const standing = (x: ArrayLike<number>, i: number, stand: Stand): Standing => {
      const side = sides[i]
      const o = SHARED + i * EACH
      const turn = qMul(qMul(starts[i], qAxis(X, -flat)), qFromVector([x[o], x[o + 1], x[o + 2]]))
      const ankle = stand.foot(stand.ankle)
      if (side === 'r') ankle[0] *= -1
      const at = sub(add(world.p[BONE[`foot_${side}`]], [x[o + 4], x[o + 5], x[o + 6]]), rotate(turn, ankle))
      return { turn, at, bend: x[o + 3] }
    }
    const pieces = (x: ArrayLike<number>, block = base.block) => {
      const plan = { ...planOf(x), block }
      return sides.map((side, i) => {
        const shape = shapeShoe(plan, forms[side]!, ROUGH)
        const place = standing(x, i, shape.stand)
        return { shape, place, drawn: drawnShoe(shape, side, place, cam) }
      })
    }
    // the outline counts by its area, whatever the resolution of the photo
    const weight = Math.sqrt((pixel * pixel) / 3e-5)
    const facing = Math.sqrt((pixel * pixel) / 3e-4) / 0.9
    /** Turns of a foot that stands flat on the ground and points anywhere. */
    const level = (i: number) =>
      Array.from({ length: 15 }, (_, n): Vec3 => {
        const own = rotate(starts[i], [0, 0, 1])
        const height = dot(own, up)
        const flatly = own.map((v, k) => v - up[k] * height) as Vec3
        const z = rotate(qAxis(up, (n - 7) * 0.2), Math.hypot(...flatly) > 0.2 ? unit(flatly) : ahead)
        return qToVector(qMul(qInv(qMul(starts[i], qAxis(X, -flat))), qBasis(cross(up, z), up, z)))
      })
    const options = (wide: number) => ({ steps: knobs.map((k) => k.step * wide), lower: knobs.map((k) => k.low), upper: knobs.map((k) => k.high), maxIterations: 10, damping: 1e-2, tolerance: 4e-3 })
    /** What is wrong with a stand, seen with an eye that blurs by so many metres. */
    const problem = (blur: number) => {
      const radius = Math.max(1, Math.round(blur / pixel))
      const fields = windows.map((w) => ({ w, now: new Float32Array(w.target.length), spare: new Float32Array(w.target.length), depth: new Float32Array(w.target.length), normal: new Float32Array(w.target.length * 3), away: new Float32Array(w.target.length) }))
      const step = Math.max(1, radius >> 1)
      const count = fields.reduce((n, { w }) => n + 4 * Math.ceil(w.width / step) * Math.ceil(w.height / step), 0) + knobs.length + 2 + sides.length * 3
      const measure = (at: ArrayLike<number>, out: Float64Array) => {
          const all = pieces(at)
          let n = 0
          for (const { w, now, spare, depth, normal, away } of fields) {
            depth.fill(0)
            for (const { drawn } of all) paint(drawn, w, depth, normal)
            // which way the surface faces tells a tilted foot from a high heel
            for (let k = 0; k < 3; k++) {
              for (let i = 0; i < away.length; i++) away[i] = depth[i] > 0 && w.target[i] ? (normal[i * 3 + k] - w.normals[i * 3 + k]) * w.counts[i] : 0
              blurInto(away, spare, w.width, w.height, radius)
              for (let y = 0; y < w.height; y += step) for (let c = 0; c < w.width; c += step) out[n++] = away[y * w.width + c] * facing * step
            }
            for (let i = 0; i < now.length; i++) now[i] = ((depth[i] > 0 ? 1 : 0) - w.target[i]) * w.counts[i]
            blurInto(now, spare, w.width, w.height, radius)
            for (let y = 0; y < w.height; y += step) for (let c = 0; c < w.width; c += step) out[n++] = now[y * w.width + c] * weight * step
          }
          knobs.forEach((k, i) => (out[n++] = (at[i] - k.prior) / k.sigma))
          // wedges are rare: without a block the heel is hardly higher than the ball
          out[n++] = base.block || bare ? 0 : Math.max(0, at[5] - at[4] - 0.01) / 0.003
          const floor = floorOf(at)
          const heights = apart === null ? null : all.map(({ drawn }) => Math.min(...drawn.map(({ points }) => dot(floor, lowest(points, floor)))))
          out[n++] = heights ? (heights[0] - heights[1] - apart!) / LEVEL : 0
          for (const { place } of all) {
            // the toes stand flat, unless the photo says otherwise clearly
            const normal = rotate(qMul(place.turn, qAxis(X, -place.bend)), [0, 1, 0])
            const lean = [dot(normal, right) - at[7], dot(normal, ahead) - at[6]]
            const l = Math.hypot(...lean)
            const soft = l > 1e-6 ? (3 * Math.tanh(l / (apart === null ? 0.05 : 0.03) / 3)) / l : 0
            out[n++] = lean[0] * soft
            out[n++] = lean[1] * soft
            // from above nobody sees the sole of a shoe that stands on the ground
            const sight = unit(place.at)
            out[n++] = dot(up, sight) < -0.08 ? Math.max(0, 0.04 + dot(normal, sight)) / 0.03 : 0
          }
      }
      return { measure, count, options: options(blur > 0.01 ? 2.5 : 1.5) }
    }
    const [coarse, ...finer] = blurs.map(problem)
    // a solver only finds the hole it starts in, so it starts from the best turn of all and from the best flat one
    const plain = Float64Array.from(knobs, (k) => k.prior)
    const all = sides.map((side) => (seen[side] < CROSSED ? FAR_TURNS : TURNS))
    const begin = from ? [from] : [all, sides.map((_, i) => level(i))].map((turns) => lookAround(plain, coarse.count, coarse.measure, turns))
    const { x, cost } = begin
      .map((start) => finer.reduce((at, { measure, count, options }) => levenbergMarquardt(measure, at.x, count, options), levenbergMarquardt(coarse.measure, start, coarse.count, coarse.options)))
      .reduce((a, b) => (b.cost < a.cost ? b : a))
    const miss = (at: ArrayLike<number>) => {
      const all = pieces(at)
      let [wrong, right] = [0, 0]
      for (const w of windows) {
        const now = new Float32Array(w.target.length)
        const normal = new Float32Array(w.target.length * 3)
        for (const { drawn } of all) paint(drawn, w, now, normal)
        for (let i = 0; i < now.length; i++) {
          if (w.counts[i] && now[i] > 0 !== w.target[i] > 0) wrong++
          right += w.target[i]
        }
      }
      return wrong / Math.max(1, right)
    }
    /** Whether the photo shows free ground between the heel and the ball: how much of what a wedge would fill there is not shoe. */
    const arch = () => {
      let [free, all] = [0, 0]
      const [open, full] = [pieces(x, 1), pieces(x, 0)]
      for (const w of windows) {
        const [a, b] = [open, full].map((shoes) => {
          const depth = new Float32Array(w.target.length)
          for (const { drawn } of shoes) paint(drawn, w, depth, new Float32Array(w.target.length * 3))
          return depth
        })
        for (let i = 0; i < a.length; i++) {
          if (a[i] > 0 || b[i] <= 0 || !w.counts[i]) continue
          all++
          free += 1 - w.target[i] * Math.min(1, w.counts[i])
        }
      }
      return all * pixel * pixel > 1e-4 ? free / all : 0
    }
    return { first, x, cost, arch, floor: floorOf(x), plan: planOf(x), pieces: () => pieces(x), miss: [miss(Float64Array.from(knobs, (k) => k.prior)), miss(x)] as [number, number] }
  }

  let best = attempt({}, [0.014, 0.0055])
  if (!bare) {
    // a high heel has to show itself, a flat shoe is what people usually wear
    const high = attempt({ heel: 0.09, front: 0.018, block: 1 }, [0.014, 0.0055])
    // the block of a heel is a small part of the outline. Where the ground is seen in front of it, or the leather faces as on a heel, that tells more
    // the lifted heel of a walking foot leaves the ground free as well
    const walks = best.miss[1] < FITS && best.arch() > FREE
    const near = !walks && high.plan.heel - high.plan.front > HIGH && high.miss[1] < best.miss[1] + 0.025 && high.cost < 1.25 * best.cost
    const better = high.miss[1] < 0.85 * best.miss[1] || near
    if (better && high.arch() > FREE) best = high
    const { plan } = best
    if (!plan.block && plan.heel - plan.front > 0.01) {
      const cut = attempt({ block: 1 }, [0.0055], best.x)
      if (cut.cost < 0.965 * best.cost && cut.miss[1] < best.miss[1] && cut.arch() > FREE) best = cut
    }
  }
  if (sides.length === 2) {
    const [l, r] = best.pieces().map(({ drawn }) => drawn.flatMap(({ points }) => Array.from(points)))
    const { up: floor, move, apart } = levelFloor(best.floor, { l, r })
    const x = best.x.slice()
    x[6] = dot(floor, ahead) / dot(floor, up)
    x[7] = dot(floor, right) / dot(floor, up)
    sides.forEach((side, i) => move[side].forEach((v, k) => (x[SHARED + i * EACH + 4 + k] += v)))
    const level = attempt(best.first, [0.0055], x, apart)
    if (level.miss[1] < best.miss[1] + 0.04) best = level
  }
  const { plan, miss, floor } = best
  const feet: FeetFit['feet'] = { l: null, r: null }
  best.pieces().forEach(({ place }, i) => (feet[sides[i]] = { ...place, form: forms[sides[i]]! }))
  return { plan, feet, up: floor, bare, miss }
}

/** From this drop on a heel is a high one. Lower ones look like flat shoes, and flat shoes like them. */
const HIGH = 0.055
/** Up to this share of wrong pixels a flat shoe explains the outline by itself. */
const FITS = 0.13
/** Share of the place below the arch that has to be seen empty before a heel stands on its own. */
const FREE = 0.6
const PITCH = [0, -0.4, 0.4]
const YAW = [0, -0.35, 0.35, -0.7, 0.7, -1.05, 1.05]
const ROLL = [0, -0.35, 0.35, -0.7, 0.7]
/** Legs that are crossed turn a foot further, and leave the network in doubt. */
const CROSSED = 0.35
const FAR_PITCH = [0, -0.45, 0.45, 0.9]
const FAR_YAW = [0, -0.45, 0.45, -0.9, 0.9, -1.35, 1.35]
const FAR_ROLL = [0, -0.45, 0.45, -0.9, 0.9]
const turnsOf = (pitch: number[], yaw: number[], roll: number[]) => roll.flatMap((c) => yaw.flatMap((b) => pitch.map((a): Vec3 => [a, b, c])))
const TURNS = turnsOf(PITCH, YAW, ROLL)
const FAR_TURNS = turnsOf(FAR_PITCH, FAR_YAW, FAR_ROLL)

/** Takes the best of the given turns for each foot. */
function lookAround(from: Float64Array, count: number, measure: (x: Float64Array, out: Float64Array) => void, turns: Vec3[][]): Float64Array {
  const out = new Float64Array(count)
  const x = from.slice()
  const cost = () => {
    measure(x, out)
    let sum = 0
    for (let i = 0; i < out.length; i++) sum += out[i] * out[i]
    return sum
  }
  let least = Infinity
  for (let round = 0; round < Math.min(2, turns.length); round++)
    turns.forEach((list, i) => {
      const o = SHARED + i * EACH
      let best = x.slice(o, o + 3)
      for (const turn of list) {
        x.set(turn, o)
        const now = cost()
        if (now < least) [least, best] = [now, x.slice(o, o + 3)]
      }
      x.set(best, o)
    })
  return x
}

/** Finds both feet and moves the legs there. Leaves `world` alone when the photo does not tell enough. */
export function placeFeet(input: Omit<FeetInput, 'points'>): FeetFit | null {
  const { model, rest, rig, world } = input
  const points = skinPositions(rest.slice(0, SKIN * 3), model.skinBones, model.skinWeights, skinMatrices(rig, world))
  const fit = fitFeet({ ...input, points })
  if (!fit || fit.miss[1] > Math.max(0.3, 0.7 * fit.miss[0])) return null
  standFeet(rig, world, fit)
  return fit
}

/** Moves the bones of the legs so that the feet stand as they were found. */
export function standFeet(rig: Rig, world: WorldPose, { plan, feet }: FeetFit): void {
  for (const side of SIDES) {
    const found = feet[side]
    if (!found) continue
    const { form, turn, at, bend } = found
    const { stand } = shapeShoe(plan, form, { columns: 4, upper: 2 })
    const ankle = stand.foot(stand.ankle)
    if (side === 'r') ankle[0] *= -1
    const foot = BONE[`foot_${side}`]
    const ball = BONE[`ball_${side}`]
    reach(world, BONE[`thigh_${side}`], add(at, rotate(turn, ankle)))
    const bones = bonesOf(rig, form, stand.raise, { turn, bend })
    world.q[foot] = bones.foot
    world.q[ball] = bones.ball
    world.p[ball] = add(world.p[foot], rotate(bones.foot, rig.offset[ball]))
  }
}

interface Drawn {
  /** In camera space. */
  points: Float32Array
  xy: Float32Array
  normals: Float32Array
  triangles: number[]
}

/** The sheets of a shoe in the pixels of the view. */
function drawnShoe(shape: Shape, side: Side, place: Standing, cam: PhotoCamera): Drawn[] {
  return shape.sheets.map((sheet) => {
    const points = placeShoe(sheet.points, side, shape.stand, place)
    // the upper is built upwards, all other sheets downwards
    const triangles = gridOf(sheet.columns, sheet.rows, (sheet.id === 'upper') !== (side === 'r'))
    return { points, xy: projectPoints(cam, points), normals: vertexNormals(points, triangles), triangles }
  })
}

const grids = new Map<number, number[]>()
function gridOf(columns: number, rows: number, flip: boolean): number[] {
  const key = (columns * 1000 + rows) * 2 + (flip ? 1 : 0)
  let grid = grids.get(key)
  if (!grid) grids.set(key, (grid = facesOf({ columns, rows }, 0, flip)))
  return grid
}

/** Draws sheets into a window: inverse depth, and the direction the nearest surface faces. */
function paint(drawn: Drawn[], { x, y, width, height }: Window, depth: Float32Array, normal: Float32Array): void {
  for (const { xy, normals, triangles } of drawn) {
    const moved = xy.slice()
    for (let i = 0; i < moved.length; i += 3) {
      moved[i] -= x
      moved[i + 1] -= y
    }
    rasterTriangles(moved, 3, triangles, width, height, (i, t, b0, b1, b2) => {
      const [a, b, c] = [triangles[t * 3] * 3, triangles[t * 3 + 1] * 3, triangles[t * 3 + 2] * 3]
      const near = b0 * moved[a + 2] + b1 * moved[b + 2] + b2 * moved[c + 2]
      if (near <= depth[i]) return
      depth[i] = near
      for (let k = 0; k < 3; k++) normal[i * 3 + k] = b0 * normals[a + k] + b1 * normals[b + k] + b2 * normals[c + k]
    })
  }
}

/** Two passes of a box in both directions, close to a bell. */
function blurInto(a: Float32Array, b: Float32Array, w: number, h: number, r: number): void {
  const n = 1 / (2 * r + 1)
  const pass = (from: Float32Array, to: Float32Array, lines: number, length: number, line: number, next: number) => {
    for (let l = 0; l < lines; l++) {
      const o = l * line
      let sum = 0
      for (let i = 0; i <= Math.min(r, length - 1); i++) sum += from[o + i * next]
      for (let i = 0; i < length; i++) {
        to[o + i * next] = sum * n
        if (i + r + 1 < length) sum += from[o + (i + r + 1) * next]
        if (i - r >= 0) sum -= from[o + (i - r) * next]
      }
    }
  }
  pass(a, b, h, w, w, 1)
  pass(b, a, w, h, 1, w)
  pass(a, b, h, w, w, 1)
  pass(b, a, w, h, 1, w)
}

/** Pixels in front of which a leg stands. */
function legsIn({ model, points, triangles, rest, view, rig }: FeetInput, cam: PhotoCamera): Float32Array {
  const xy = projectPoints(cam, points)
  const high = Math.max(rig.joints.foot_l[1], rig.joints.foot_r[1]) + 0.02
  const list: number[] = []
  for (let t = 0; t < triangles.length; t += 3) {
    const v = triangles[t]
    if (rest[v * 3 + 1] > high && /^(calf|thigh)/.test(BONES[model.skinBones[v * 4]] ?? '')) list.push(v, triangles[t + 1], triangles[t + 2])
  }
  const out = new Float32Array(view.size * view.size)
  rasterTriangles(xy, 3, list, view.size, view.size, (i) => (out[i] = 1))
  return out
}

function windowOf(side: Side, { world, view, mask, camera }: FeetInput, cam: PhotoCamera, step: number, legs: Float32Array): Window | null {
  const { size, crop } = view
  const place = (p: Vec3) => [cam.cx - (cam.focal * p[0]) / p[2], cam.cy + (cam.focal * p[1]) / p[2]]
  const ankle = world.p[BONE[`foot_${side}`]]
  const [ax, ay] = place(ankle)
  const [bx, by] = place(world.p[BONE[`ball_${side}`]])
  const [kx, ky] = place(world.p[BONE[`calf_${side}`]])
  const metre = cam.focal / -ankle[2]
  const reachOf = 0.2 * metre
  const x = Math.max(0, Math.floor(Math.min(ax, bx) - reachOf))
  const y = Math.max(0, Math.floor(Math.min(ay, by) - 0.6 * reachOf))
  const width = Math.min(cam.width, Math.ceil(Math.max(ax, bx) + reachOf)) - x
  const height = Math.min(cam.height, Math.ceil(Math.max(ay, by) + reachOf)) - y
  if (width < 12 || height < 12) return null
  // down the shin, as the photo shows it. A shin that points at the camera says nothing, then down is down
  const shin = Math.hypot(ax - kx, ay - ky)
  const [dx, dy] = shin > 0.12 * metre ? [(ax - kx) / shin, (ay - ky) / shin] : [0, 1]
  const target = new Float32Array(width * height)
  const counts = new Float32Array(width * height)
  const normals = new Float32Array(width * height * 3)
  const { clothes, other, bodySkin } = view.classes
  const scale = (2 * crop.half) / size
  const { image } = view
  let sure = 0
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const o = j * width + i
      const at = Math.min(size - 1, Math.floor((j + y + 0.5) * step)) * size + Math.min(size - 1, Math.floor((i + x + 0.5) * step))
      const [u, v] = [(i + x + 0.5) * step * scale + crop.cx - crop.half, (j + y + 0.5) * step * scale + crop.cy - crop.half]
      if (u < 2 || v < 2 || u > camera.width - 2 || v > camera.height - 2) continue
      if (mask.data[at] < 0.5) {
        counts[o] = 1
        continue
      }
      if (legs[at]) continue
      const down = (i + x - ax) * dx + (j + y - ay) * dy
      if (down < HEM * metre) continue
      // the far foot of a pair belongs to the other one, but both are drawn
      const known = smoothstep(0.25, 0.6, clothes.data[at] + other.data[at] + bodySkin.data[at])
      if (known <= 0) continue
      target[o] = 1
      // black shoes and the shadow between them and below their heels are one dark patch, and its outline is not that of a shoe
      const light = Math.max(image.data[at * 4], image.data[at * 4 + 1], image.data[at * 4 + 2])
      counts[o] = known * (1 - SHADE * (1 - smoothstep(...BLACK, light)))
      for (let k = 0; k < 3; k++) normals[o * 3 + k] = view.normals.data[at * 3 + k]
      sure++
    }
  return { side, x, y, width, height, target, counts, normals, sure }
}

/** Share of bare skin among the pixels of a foot. */
function skinShare({ x, y, width, target }: Window, view: View, step: number): number {
  let [skin, all] = [0, 0]
  target.forEach((t, i) => {
    if (!t) return
    all++
    skin += samplePlane(view.classes.bodySkin, (x + (i % width) + 0.5) * step, (y + Math.floor(i / width) + 0.5) * step)
  })
  return all ? skin / all : 0
}

/** How far a foot was turned against the start, for tests and remarks. */
export const turned = (a: Quat, b: Quat): number => Math.hypot(...qToVector(qMul(qInv(a), b)))
