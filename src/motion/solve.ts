/**
 * Puts a pose made for one body onto another. The pose is played by two performers at once: the reference
 * figure it was made for, and the avatar. What has to survive a change of proportions is read from the reference and
 * rebuilt on the avatar with inverse kinematics: where the feet stand, how high soles, hands and seat
 * are above the ground, and what the hands touch.
 */
import { BONE, reach, type Pose, type Side, type WorldPose } from '@/body/skeleton'
import { add, dist, dot, ease, len, mul, qAxis, qBetween, qInv, qMul, qUnit, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import { carry, copy3, copy4, copyPose, fk, lift, localInto, localize, newPose, newWorld } from './fk'
import { lowest, OWN_ARM, type Figure } from './figure'

/** Where one foot stands, in metres, for later passes that must not move it. */
export interface Footing {
  /** Ankle. */
  p: Vec3
  q: Quat
  /** Height of the lowest point of the sole. */
  clear: number
  /** 1 on the ground, falling to 0 a few centimetres above it. */
  planted: number
}

export interface Solved {
  pose: Pose
  feet: Record<Side, Footing>
}

export const newSolved = (): Solved => {
  const foot = (): Footing => ({ p: [0, 0, 0], q: [0, 0, 0, 1], clear: 0, planted: 1 })
  return { pose: newPose(), feet: { l: foot(), r: foot() } }
}

const LEFT = { side: 'l' as const, sign: 1, foot: 'footL' as const, hand: 'handL' as const, clavicle: BONE.clavicle_l, arm: BONE.upperarm_l, thigh: BONE.thigh_l }
const RIGHT = { side: 'r' as const, sign: -1, foot: 'footR' as const, hand: 'handR' as const, clavicle: BONE.clavicle_r, arm: BONE.upperarm_r, thigh: BONE.thigh_r }
const LIMBS = [LEFT, RIGHT] as const
const CHEST = BONE.spine_03

const turn = (figure: Figure, world: WorldPose, pose: Pose, bone: number, parent: number, by: Quat) => {
  copy4(qUnit(qMul(by, world.q[bone])), world.q[bone])
  localInto(world.q[parent], world.q[bone], pose.q[bone])
  carry(figure.rig, world, bone, pose)
}

/** Shoulders rise with the arm. The library clips hardly move them, which makes raised arms look boxy. */
function shrugWithArms(figure: Figure, world: WorldPose, pose: Pose): void {
  const up = rotate(world.q[CHEST], [0, 1, 0])
  const front = rotate(world.q[CHEST], [0, 0, 1])
  for (const { sign, clavicle, arm } of LIMBS) {
    const raised = Math.acos(Math.min(1, Math.max(-1, -dot(rotate(world.q[arm], [0, 1, 0]), up))))
    const wanted = 0.24 * Math.max(0, raised - 0.96)
    if (wanted < 1e-3) continue
    const has = Math.max(0, sign * Math.asin(Math.min(1, Math.max(-1, dot(rotate(world.q[clavicle], [1, 0, 0]), up)))))
    if (wanted - has <= 1e-3) continue
    const before: Quat = [...world.q[arm]]
    copy4(qMul(qAxis(front, sign * (wanted - has)), world.q[clavicle]), world.q[clavicle])
    localInto(world.q[CHEST], world.q[clavicle], pose.q[clavicle])
    localInto(world.q[clavicle], before, pose.q[arm])
    carry(figure.rig, world, clavicle, pose)
  }
}

/** Hanging arms open or close a little, because wide hips need more room than narrow ones. */
function openArms(figure: Figure, reference: Figure, world: WorldPose, pose: Pose): void {
  const spread = Math.min(0.35, Math.max(-0.12, (figure.hang - reference.hang) * 0.7))
  if (Math.abs(spread) < 1e-3) return
  const front = rotate(world.q[CHEST], [0, 0, 1])
  for (const { sign, clavicle, arm } of LIMBS) {
    const y = rotate(world.q[arm], [0, 1, 0])
    const hanging = ease((-y[1] - 0.75) / 0.2)
    if (hanging > 0) turn(figure, world, pose, arm, clavicle, qAxis(front, sign * spread * hanging))
  }
}

export class Solver {
  private readonly there = newWorld()
  private readonly here = newWorld()
  private readonly work = newPose()

  /**
   * @param heading direction the hips face on average, so that a wider stance opens sideways
   */
  solve(figure: Figure, reference: Figure, pose: Pose, heading: number, out: Solved): Solved {
    const { rig } = figure
    if (figure === reference) return this.keep(figure, pose, out)
    const R = fk(reference.rig, pose, this.there)
    const q = copyPose(pose, this.work)
    const W = fk(rig, q, this.here)
    const L = reference.rig.leg
    const s = rig.leg / L
    openArms(figure, reference, W, q)
    shrugWithArms(figure, W, q)

    // sitting and lying: the same clearance below seat, back and thighs
    const seat = Math.max(0, lowest(reference, R, 'body'))
    const sits = 1 - ease((seat / L - 0.03) / 0.12)
    if (sits > 0) lift(W, sits * (seat * s - lowest(figure, W, 'body')))

    // feet: the scaled footprints, moved apart by the difference in hip width
    const wider = figure.hips - reference.hips * s
    const hx = Math.cos(heading) * wider
    const hz = -Math.sin(heading) * wider
    const shift = sub(mul(add(W.p[LEFT.thigh], W.p[RIGHT.thigh]), 0.5), mul(add(R.p[LEFT.thigh], R.p[RIGHT.thigh]), 0.5 * s))
    const span = (rig.thigh + rig.calf) * 0.999
    let drop = 0
    for (const { side, sign, foot, thigh } of LIMBS) {
      const ankle = thigh + 2
      const from = R.p[ankle]
      const clear = Math.max(0, lowest(reference, R, foot))
      const planted = 1 - ease((clear / L - 0.02) / 0.06)
      const to = out.feet[side]
      to.clear = clear * s
      to.planted = planted
      to.p[0] = from[0] * s + sign * hx + shift[0]
      to.p[2] = from[2] * s + sign * hz + shift[2]
      const onGround = clear * s - (lowest(figure, W, foot) - W.p[ankle][1])
      const free = from[1] * s + shift[1]
      to.p[1] = Math.max(onGround, onGround * planted + free * (1 - planted))
      copy4(W.q[ankle], to.q)
      const hip = W.p[thigh]
      const flat = (to.p[0] - hip[0]) ** 2 + (to.p[2] - hip[2]) ** 2
      drop = Math.max(drop, (hip[1] - to.p[1] - Math.sqrt(span * span - Math.min(span * span * 0.98, flat))) * planted)
    }
    lift(W, -drop)
    for (const { side, thigh } of LIMBS) plant(figure, W, q, thigh, out.feet[side])
    this.touch(figure, reference, R, W, q)
    localize(rig, W, out.pose)
    return out
  }

  /** A pose made on this very body needs no correction. */
  private keep(figure: Figure, pose: Pose, out: Solved): Solved {
    copyPose(pose, out.pose)
    const W = fk(figure.rig, pose, this.here)
    for (const { side, foot, thigh } of LIMBS) {
      const to = out.feet[side]
      copy3(W.p[thigh + 2], to.p)
      copy4(W.q[thigh + 2], to.q)
      to.clear = lowest(figure, W, foot)
      to.planted = 1 - ease((to.clear / figure.rig.leg - 0.02) / 0.06)
    }
    return out
  }

  /** Hands keep touching what they touch: head, trunk, thighs, the other arm, each other and the ground. */
  private touch(figure: Figure, reference: Figure, R: WorldPose, W: WorldPose, q: Pose): void {
    const L = reference.rig.leg
    const s = figure.rig.leg / L
    const [l, r] = LIMBS.map(({ side, arm }) => {
      const hand = arm + 2
      const from = add(R.p[hand], rotate(R.q[hand], reference.palm[side]))
      const to = add(W.p[hand], rotate(W.q[hand], figure.palm[side]))
      let sum = 0
      let move: Vec3 = [0, 0, 0]
      for (let k = 0; k < figure.places.length; k++) {
        if (k === OWN_ARM[side]) continue
        const a = reference.places[k]
        const b = figure.places[k]
        const local = sub(rotate(qInv(R.q[a.bone]), sub(from, R.p[a.bone])), a.centre)
        const u: Vec3 = [local[0] / a.radius[0], local[1] / a.radius[1], local[2] / a.radius[2]]
        const away = (1 - 1 / Math.max(len(u), 1e-3)) * len(local)
        const near = 1 - ease((away - 0.03) / 0.09)
        if (near <= 0) continue
        const goal = add(W.p[b.bone], rotate(W.q[b.bone], add(b.centre, [u[0] * b.radius[0], u[1] * b.radius[1], u[2] * b.radius[2]])))
        move = add(move, mul(sub(goal, to), near))
        sum += near
      }
      return { from, to, move: mul(move, 1 / Math.max(1, sum)) }
    })
    const apart = sub(l.from, r.from)
    const together = 1 - ease((len(apart) / reference.hand - 0.5) / 1.3)
    if (together > 0) {
      const gap = sub(add(l.to, l.move), add(r.to, r.move))
      const fix = mul(sub(mul(apart, figure.hand / reference.hand), gap), together / 2)
      l.move = add(l.move, fix)
      r.move = sub(r.move, fix)
    }
    for (const limb of LIMBS) {
      const { move } = limb === LEFT ? l : r
      const clear = Math.max(0, lowest(reference, R, limb.hand))
      const down = 1 - ease((clear / L - 0.02) / 0.08)
      if (down > 0) {
        move[0] *= 1 - down
        move[1] = move[1] * (1 - down) + down * (clear * s - lowest(figure, W, limb.hand))
        move[2] *= 1 - down
      }
      if (len(move) < 2e-4) continue
      const hand = limb.arm + 2
      reach(W, limb.arm, add(W.p[hand], move))
      carry(figure.rig, W, hand, q)
    }
  }
}

/** Bends the leg so that the ankle is where the footing says. The foot keeps its own rotation. */
export function plant(figure: Figure, world: WorldPose, pose: Pose, thigh: number, foot: Footing): void {
  const ankle = thigh + 2
  reach(world, thigh, foot.p)
  copy4(foot.q, world.q[ankle])
  carry(figure.rig, world, ankle, pose)
}

/**
 * Turns arms out of the trunk. Elbow, forearm, wrist and palm are tested against the slices of the figure;
 * a point inside is moved out level with the ground by turning the whole arm, as people do.
 * `weight` fades the correction per side.
 */
export function clearArms(figure: Figure, world: WorldPose, pose: Pose, weight: Record<Side, number>): void {
  const [atElbow, atWrist, atPalm] = figure.arm
  for (const { side, sign, clavicle, arm } of LIMBS) {
    if (weight[side] <= 0) continue
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < 4; k++) {
        const elbow = world.p[arm + 1]
        const wrist = world.p[arm + 2]
        const point: Vec3 = k === 0 ? elbow : k === 1 ? mul(add(elbow, wrist), 0.5) : k === 2 ? wrist : add(wrist, rotate(world.q[arm + 2], [0, figure.palm[side][1], 0]))
        // skin gives way a little, so a light touch is fine
        const thick = (k === 0 ? atElbow : k === 1 ? (atElbow + atWrist) / 2 : k === 2 ? atWrist : atPalm) * 0.8
        const out = pushOut(figure, world, point, thick, sign)
        if (!out) continue
        const shoulder = world.p[arm]
        const to = add(point, mul(out, weight[side]))
        turn(figure, world, pose, arm, clavicle, qBetween(unit(sub(point, shoulder)), unit(sub(to, shoulder))))
      }
    }
  }
}

function pushOut(figure: Figure, world: WorldPose, point: Vec3, thick: number, sign: number): Vec3 | null {
  let best: Vec3 | null = null
  let far = 1e-4
  for (const { bone, centre, radius } of figure.trunk) {
    const middle = world.p[bone]
    if (dist(point, middle) > radius[0] + radius[2] + 0.4 * figure.rig.leg) continue
    const p = sub(rotate(qInv(world.q[bone]), sub(point, middle)), centre)
    const h = p[1] / radius[1]
    const x = p[0] / (radius[0] + thick)
    const z = p[2] / (radius[2] + thick)
    const flat = x * x + z * z
    if (Math.abs(h) >= 1 || flat + h * h >= 1) continue
    const rim = Math.sqrt(1 - h * h)
    const f = Math.sqrt(flat)
    const move: Vec3 = f > 0.05 ? [p[0] * (rim / f - 1), 0, p[2] * (rim / f - 1)] : [sign * radius[0] * rim, 0, 0]
    const d = len(move)
    if (d > far) {
      far = d
      best = rotate(world.q[bone], move)
    }
  }
  return best
}
