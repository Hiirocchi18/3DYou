/**
 * How a person stands in high heels. Clips and poses are made for flat feet, and so is the resting body. Here the heels go
 * up and the toes stay flat, whatever the pose, as far as the pose does not do that already: the one in the photo does.
 */
import { BONE, BONE_COUNT, SIDES, type Pose, type Rig, type Side } from '@/body/skeleton'
import { clamp } from '@/core/linalg'
import { cross, qAxis, qInv, qMul, qUnit, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'

/** The part of a mesh that counts here, at rest. */
export interface Sole {
  positions: ArrayLike<number>
  bones: ArrayLike<number>
  weights: ArrayLike<number>
}

export interface Stance {
  /** Angle by which each foot is raised at the heel, in radians. */
  raise: Record<Side, number>
  /** Thickness of the soles below the balls of the feet in metres. Lift the avatar by this much. */
  depth: number
}

export const BAREFOOT: Stance = { raise: { l: 0, r: 0 }, depth: 0 }

/** Heels lower than this are part of a flat sole. */
const LEAST = 0.012

interface Foot {
  /** To the avatar's left, in the world at rest and in the frame of the foot. */
  side: Vec3
  axis: Vec3
  /** From the ankle to the ball. */
  way: Vec3
}

function footOf(rig: Rig, side: Side): Foot {
  const way = sub(rig.joints[`ball_${side}`], rig.joints[`foot_${side}`])
  const across = unit(cross([0, 1, 0], way))
  return { side: across, axis: rotate(qInv(rig.rest[BONE[`foot_${side}`]]), across), way }
}

/** How far the ball goes down when the foot turns around the ankle. */
const dropOf = ({ side, way }: Foot, angle: number) => way[1] - rotate(qAxis(side, angle), way)[1]

/** Reads the stance off the shoes as they are fitted to the resting body. */
export function stanceOf(shoes: readonly Sole[], rig: Rig): Stance {
  if (!shoes.length) return BAREFOOT
  const raise = { l: 0, r: 0 }
  let depth = 0
  for (const side of SIDES) {
    const [foot, ball] = [BONE[`foot_${side}`], BONE[`ball_${side}`]]
    const ankle = rig.joints[`foot_${side}`]
    const heel: Vec3[] = []
    let front = Infinity
    for (const { positions, bones, weights } of shoes)
      for (let v = 0; v < positions.length / 3; v++) {
        let [onFoot, onBall] = [0, 0]
        for (let k = 0; k < 4; k++) {
          if (bones[v * 4 + k] === foot) onFoot += weights[v * 4 + k]
          if (bones[v * 4 + k] === ball) onBall += weights[v * 4 + k]
        }
        const y = positions[v * 3 + 1]
        if (onBall > 0.6) front = Math.min(front, y)
        else if (onFoot > 0.95 && y < 0.02) heel.push(sub([positions[v * 3], y, positions[v * 3 + 2]], ankle))
      }
    if (front === Infinity) continue
    depth = Math.max(depth, -front)
    const measures = footOf(rig, side)
    /** How far the heel reaches below the ball. */
    const under = (angle: number) => {
      const q = qAxis(measures.side, angle)
      let low = Infinity
      for (const p of heel) low = Math.min(low, rotate(q, p)[1])
      return front - dropOf(measures, angle) - (ankle[1] + low)
    }
    if (!heel.length || under(0) < LEAST) continue
    let [low, high] = [0, 1]
    for (let round = 0; round < 20; round++) {
      const middle = (low + high) / 2
      if (under(middle) > 0) low = middle
      else high = middle
    }
    raise[side] = low
  }
  return { raise, depth }
}

/**
 * Raises the heels of a pose in place, and the hips with them. `planted` tells how firmly each foot stands, 0 to 1: a foot in
 * the air takes the same shape but does not lift the body.
 */
export function standIn({ raise }: Stance, rig: Rig, pose: Pose, planted: Record<Side, number | boolean>): void {
  if (pose.q.length < BONE_COUNT) return
  let up = 0
  for (const side of SIDES) {
    if (!raise[side]) continue
    const [foot, ball] = [BONE[`foot_${side}`], BONE[`ball_${side}`]]
    const measures = footOf(rig, side)
    const flat = qMul(qInv(rig.rest[foot]), rig.rest[ball])
    const bent = qMul(pose.q[ball], qInv(flat))
    const [x, y, z] = measures.axis
    const toes = -2 * Math.atan2(bent[0] * x + bent[1] * y + bent[2] * z, bent[3])
    // a turn and the same turn the other way round
    const now = toes > Math.PI ? toes - 2 * Math.PI : toes < -Math.PI ? toes + 2 * Math.PI : toes
    const more = clamp(raise[side] - now, 0, raise[side])
    if (more < 1e-4) continue
    pose.q[foot] = qUnit(qMul(pose.q[foot], qAxis(measures.axis, more))) as Quat
    pose.q[ball] = qUnit(qMul(qAxis(measures.axis, -more), pose.q[ball])) as Quat
    up = Math.max(up, dropOf(measures, more) * Number(planted[side]))
  }
  pose.hip[1] += up / rig.leg
}
