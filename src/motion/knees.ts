/**
 * Knees of walking clips. In some of them the foot was pinned a little beyond the reach of the leg: the knee falls from
 * forty degrees to straight within two frames, stays locked while the heel lands, and buckles again. People stretch it
 * half as fast and land with a trace of a bend. Here the bend is rounded over time. Feet stay where they are, the hips
 * go down by the little that a bent leg is shorter, and a foot in the air comes along.
 */
import { BONE, BONE_COUNT, reach, SIDES, type Pose } from '@/body/skeleton'
import { add, dist, len, mul, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import type { Clip } from './clip'
import { lowest, type Figure } from './figure'
import { carry, copy4, fk, lift, localize, newPose, newWorld } from './fk'

/** Passes of a small average over three frames, a twenty-fourth of a second apart. */
const PASSES = 3
/** A foot this far above the ground, in leg lengths, does not carry the body any more. */
const [STANDS, FLIES] = [0.02, 0.08]

/** Changes every frame of a curve by itself and its two neighbours. Loops repeat their first frame at the end. */
function along(values: number[], loop: boolean, change: (before: number, now: number, after: number) => number): number[] {
  const n = values.length
  const at = (f: number) => (loop ? values[(f + n - 1) % (n - 1)] : values[Math.min(n - 1, Math.max(0, f))])
  return values.map((v, f) => change(at(f - 1), v, at(f + 1)))
}

function rounded(values: number[], loop: boolean): number[] {
  for (let pass = 0; pass < PASSES; pass++) values = along(values, loop, (a, b, c) => (a + 2 * b + c) / 4)
  return values
}

function poseAt({ hip, q }: Clip, frame: number, out: Pose): Pose {
  for (let c = 0; c < 3; c++) out.hip[c] = hip[frame * 3 + c]
  for (let b = 0; b < BONE_COUNT; b++) for (let c = 0; c < 4; c++) out.q[b][c] = q[(frame * BONE_COUNT + b) * 4 + c]
  return out
}

/** The same walk with knees that neither snap nor lock. `figure` is the one the clip was made for. */
export function softKnees(clip: Clip, figure: Figure): Clip {
  const { rig } = figure
  const { frames: n, loop } = clip
  if (n < 4) return clip
  const pose = newPose()
  const world = newWorld()
  const [a, b] = [rig.thigh, rig.calf]
  const legs = SIDES.map((side) => ({ thigh: BONE[`thigh_${side}`], foot: side === 'l' ? ('footL' as const) : ('footR' as const), bend: [] as number[], stands: [] as number[] }))
  const reachOf = (bend: number) => Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(bend))
  for (let f = 0; f < n; f++) {
    fk(rig, poseAt(clip, f, pose), world)
    for (const { thigh, foot, bend, stands } of legs) {
      const d = Math.min(a + b, dist(world.p[thigh], world.p[thigh + 2]))
      bend.push(Math.acos(Math.min(1, Math.max(-1, (d * d - a * a - b * b) / (2 * a * b)))))
      stands.push(Math.min(1, Math.max(0, (FLIES - lowest(figure, world, foot) / rig.leg) / (FLIES - STANDS))))
    }
  }
  const wanted = legs.map(({ bend }) => rounded(bend, loop).map(reachOf))
  // how far the hips have to go down for the leg that stands
  const down: number[] = []
  for (let f = 0; f < n; f++) {
    fk(rig, poseAt(clip, f, pose), world)
    down.push(Math.min(0, ...legs.map(({ thigh, stands }, k) => {
      const [hip, ankle] = [world.p[thigh], world.p[thigh + 2]]
      const flat = (hip[0] - ankle[0]) ** 2 + (hip[2] - ankle[2]) ** 2
      return stands[f] * (ankle[1] + Math.sqrt(Math.max(0, wanted[k][f] ** 2 - flat)) - hip[1])
    })))
  }
  // rounding makes the drop shallower, so it begins and ends a frame further out
  const sunk = rounded(along(down, loop, Math.min), loop)
  const out: Clip = { ...clip, hip: clip.hip.slice(), q: clip.q.slice() }
  for (let f = 0; f < n; f++) {
    fk(rig, poseAt(clip, f, pose), world)
    const feet = legs.map(({ thigh }): { p: Vec3; q: Quat } => ({ p: [...world.p[thigh + 2]], q: [...world.q[thigh + 2]] }))
    lift(world, sunk[f])
    legs.forEach(({ thigh, stands }, k) => {
      const away = sub(feet[k].p, world.p[thigh])
      const d = len(away)
      reach(world, thigh, add(world.p[thigh], mul(unit(away), d + (wanted[k][f] - d) * (1 - stands[f]))))
      copy4(feet[k].q, world.q[thigh + 2])
      carry(rig, world, thigh + 2, pose)
    })
    localize(rig, world, pose)
    out.hip.set(pose.hip, f * 3)
    for (let j = 0; j < BONE_COUNT; j++) {
      // neighbouring frames must not flip their sign, or the curve between them would leave the way
      const last = f * BONE_COUNT * 4 + j * 4
      const sign = clip.q[last] * pose.q[j][0] + clip.q[last + 1] * pose.q[j][1] + clip.q[last + 2] * pose.q[j][2] + clip.q[last + 3] * pose.q[j][3] < 0 ? -1 : 1
      for (let c = 0; c < 4; c++) out.q[last + c] = sign * pose.q[j][c]
    }
  }
  return out
}
