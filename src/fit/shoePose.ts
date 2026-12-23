/** Between a shoe as it stands on its own sole and the resting body, whose feet are flat: skinning in both directions. */
import { BONE, BONES, skinMatrices, type Rig } from '@/body/skeleton'
import { smoothstep } from '@/core/linalg'
import { add, qAxis, qInv, qMul, qUnit, rotate, sub, type Vec3 } from '@/core/vec'
import { toeShare } from './feet'
import { unpose } from './patch'
import { standOf, toShoe, type FootForm, type ShoePlan, type Stand } from './shoe'

export interface Last {
  form: FootForm
  stand: Stand
  /** Skin matrices that take the resting body into this shoe. */
  matrices: Float32Array
}

/** Puts the resting foot into its shoe. */
export function lastOf(rig: Rig, plan: ShoePlan, form: FootForm): Last {
  const { side, turn } = form
  const stand = standOf(plan, form)
  const world = { q: rig.rest.slice(), p: BONES.map((name) => rig.joints[name]) }
  const [calf, foot, ball] = ['calf', 'foot', 'ball'].map((name) => BONE[`${name}_${side}`])
  const ankle = fromShoe(form, stand.foot(stand.ankle))
  world.p[calf] = add(rig.joints[`calf_${side}`], sub(ankle, rig.joints[`foot_${side}`]))
  world.p[foot] = ankle
  world.q[foot] = qUnit(qMul(qMul(qMul(turn, qAxis([1, 0, 0], stand.raise)), qInv(turn)), rig.rest[foot]))
  world.p[ball] = add(ankle, rotate(world.q[foot], rig.offset[ball]))
  return { form, stand, matrices: skinMatrices(rig, world) }
}

/** From the frame of a shoe to the space of the resting body. */
export const fromShoe = ({ side, origin, turn }: Pick<FootForm, 'side' | 'origin' | 'turn'>, [x, y, z]: Vec3): Vec3 => add(origin, rotate(turn, [side === 'l' ? x : -x, y, z]))

/** Which bones move points given in the frame of the shoe: toes, foot and lower leg. */
export function shoeSkin({ form, stand }: Last, points: ArrayLike<number>): { bones: Uint16Array; weights: Float32Array } {
  const count = points.length / 3
  const bones = new Uint16Array(count * 4)
  const weights = new Float32Array(count * 4)
  const ids = ['foot', 'ball', 'calf'].map((name) => BONE[`${name}_${form.side}`])
  const height = stand.foot(stand.ankle)[1]
  for (let i = 0; i < count; i++) {
    const shin = smoothstep(-0.015, 0.035, points[i * 3 + 1] - height)
    const toes = (1 - shin) * toeShare(stand, points[i * 3 + 2])
    bones.set(ids, i * 4)
    weights.set([1 - shin - toes, toes, shin], i * 4)
  }
  return { bones, weights }
}

/** Points of a standing shoe on the resting body. */
export function toRest(last: Last, points: ArrayLike<number>, skin = shoeSkin(last, points)): Float32Array {
  const placed = new Float32Array(points.length)
  for (let i = 0; i < points.length; i += 3) placed.set(fromShoe(last.form, [points[i], points[i + 1], points[i + 2]]), i)
  return unpose(placed, skin.bones, skin.weights, last.matrices)
}

/** Points of the resting body in the frame of the shoe that stands around them. */
export function intoShoe(last: Last, points: Float32Array): Float32Array {
  const out = new Float32Array(points.length)
  for (let i = 0; i < points.length; i += 3) out.set(toShoe(last.form, [points[i], points[i + 1], points[i + 2]]), i)
  return out
}
