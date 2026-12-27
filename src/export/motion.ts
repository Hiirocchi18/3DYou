/** Movements for a file: every joint of the avatar, 30 times a second, as the stage would play them. */
import type { AvatarSpec } from '@/avatar/spec'
import type { FittedGarment } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { BONE, BONE_COUNT, BONES, PARENT, restPose, skinMatrices, solvePose, TWISTS, twistRotations, type Pose, type Rig, type Side, type WorldPose } from '@/body/skeleton'
import { add, qInv, qMul, qUnit, rotate, sub, writeMatrix, type Quat, type Vec3 } from '@/core/vec'
import { BAREFOOT, standIn, type Stance } from '@/fit/shoeStance'
import { copyPose } from '@/motion/fk'
import { clipInfo, HAND_CLIPS, Performer, poseFor } from '@/motion'
import type { Drape } from './drape'
import { breathe } from './face'
import { JOINTS, type ModelAnimation, type ModelJoint } from './model'

export const FPS = 30
/** Seconds at the end of a loop that lead back to its first picture. */
const SEAM = 0.25

/** Rotation of each joint relative to its parent, helpers included, and the place of the pelvis. */
function locals(rig: Rig, world: WorldPose): { hip: Vec3; q: Quat[] } {
  const q = world.q.map((turn, i) => (PARENT[i] < 0 ? turn : qMul(qInv(world.q[PARENT[i]]), turn)))
  return { hip: world.p[0], q: [...q, ...twistRotations(rig, world)] }
}

/** World rotations and places behind the skin matrices of the stage. */
export function worldOf(rig: Rig, matrices: ArrayLike<number>): WorldPose {
  const q: Quat[] = []
  const p: Vec3[] = []
  for (let b = 0; b < BONE_COUNT; b++) {
    const o = b * 16
    const [x, y, z] = [0, 4, 8].map((c): Vec3 => [matrices[o + c], matrices[o + c + 1], matrices[o + c + 2]])
    const [jx, jy, jz] = rig.joints[BONES[b]]
    p.push([0, 1, 2].map((r) => matrices[o + r] * jx + matrices[o + 4 + r] * jy + matrices[o + 8 + r] * jz + matrices[o + 12 + r]) as Vec3)
    q.push(qUnit(qMul(fromAxes(x, y, z), rig.rest[b])))
  }
  return { q, p }
}

/** Quaternion of a rotation given by its columns. */
function fromAxes(x: Vec3, y: Vec3, z: Vec3): Quat {
  const trace = x[0] + y[1] + z[2]
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1)
    return [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4]
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2])
    return [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s]
  }
  if (y[1] > z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2])
    return [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s]
  }
  const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1])
  return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s]
}

/** The skeleton of a file: at rest, and as it stands on the stage. */
export function jointsOf(rig: Rig, world: WorldPose): ModelJoint[] {
  const rest = locals(rig, solvePose(rig, restPose(rig)))
  const pose = locals(rig, world)
  return JOINTS.map((name, i) => {
    const limb = i < BONE_COUNT ? i : BONE[TWISTS[i - BONE_COUNT][1]]
    const parent = i < BONE_COUNT ? PARENT[i] : limb
    const place: Vec3 = i >= BONE_COUNT ? [0, 0, 0] : rig.offset[i]
    // inverse of a rotation and a translation
    const back = qInv(rig.rest[limb])
    const inverse = new Array<number>(16).fill(0)
    writeMatrix(back, rotate(back, sub([0, 0, 0], rig.joints[BONES[limb]])), inverse)
    return { name, parent, inverse, rest: { t: i ? place : rest.hip, q: rest.q[i] }, pose: { t: i ? place : pose.hip, q: pose.q[i] } }
  })
}

/** Collects frames into tracks. Neighbouring rotations never flip their sign, which linear blending would show as a jerk. */
class Take {
  private readonly frames: { hip: Vec3; q: Quat[] }[] = []

  constructor(private readonly rig: Rig, private readonly drape?: Drape) {
    drape?.begin()
  }

  add(pose: Pose): void {
    this.drape?.keep()
    const { hip, q } = locals(this.rig, solvePose(this.rig, pose))
    const last = this.frames.at(-1)
    this.frames.push({ hip: [...hip], q: q.map((turn, j) => (last && turn.reduce((s, x, c) => s + x * last.q[j][c], 0) < 0 ? (turn.map((x) => -x) as Quat) : ([...turn] as Quat))) })
  }

  /** Bends the end of a loop so that its last picture is its first. */
  close(): void {
    const { frames } = this
    const first = frames[0]
    const last = frames[frames.length - 1]
    const span = Math.min(frames.length - 1, Math.round(SEAM * FPS))
    this.drape?.close(span)
    const slip = sub(first.hip, last.hip)
    const turns = first.q.map((q, j) => {
      const by = qMul(q, qInv(last.q[j]))
      return by[3] < 0 ? (by.map((x) => -x) as Quat) : by
    })
    for (let k = 0; k <= span; k++) {
      const frame = frames[frames.length - 1 - span + k]
      const t = span ? k / span : 1
      const share = t * t * (3 - 2 * t)
      frame.hip = add(frame.hip, slip.map((x) => x * share) as Vec3)
      frame.q = frame.q.map((q, j) => qUnit(qMul(qUnit([turns[j][0] * share, turns[j][1] * share, turns[j][2] * share, 1 - share + turns[j][3] * share]), q)))
    }
  }

  tracks(name: string, joints = JOINTS.map((_, j) => j), withHip = true): ModelAnimation {
    const { frames } = this
    return {
      name,
      times: Float32Array.from(frames, (_, f) => f / FPS),
      hip: withHip ? Float32Array.from(frames.flatMap((f) => f.hip)) : null,
      turns: joints.map((joint) => ({ joint, q: Float32Array.from(frames.flatMap((f) => f.q[joint])) })),
    }
  }
}

const HAND_JOINTS = JOINTS.flatMap((name, j) => (/^(hand|thumb|index|middle|ring|pinky)_/.test(name) ? [j] : []))

interface Director {
  rig: Rig
  model: BodyModel
  positions: Float32Array
  spec: AvatarSpec
  /** High heels raise the feet in every movement, as on the stage. */
  stance?: Stance
  /** What is worn: hands rest on a coat, not inside it. */
  garments?: readonly FittedGarment[]
  /** Skirts and coats that move along. */
  drape?: Drape
}

/** One movement: a body clip or still pose with the hands and adjustments of the document, or a hand animation for both hands. */
export async function bakeClip(id: string, { rig, model, positions, spec, stance = BAREFOOT, garments, drape }: Director, standing: Pose, signal?: AbortSignal): Promise<ModelAnimation | null> {
  const performer = new Performer(rig, { model, positions })
  // breath and swaying never repeat, so a loop could not close with them
  performer.setLife({ breathing: 0, blink: false })
  performer.setAdjust(spec.motion.adjust)
  if (garments) performer.wear(garments)
  const info = clipInfo(id)
  const hand = HAND_CLIPS.find((h) => h.id === id)
  if (hand) {
    performer.hold(standing, 0)
    await Promise.all((['l', 'r'] as Side[]).map((side) => performer.hand(side, id, 0)))
    performer.finish()
    const take = new Take(rig)
    const frames = Math.max(1, Math.round(hand.duration * FPS))
    for (let f = 0; f <= frames; f++) {
      if (f % 20 === 19) await pause(signal)
      for (const side of ['l', 'r'] as Side[]) performer.seekHand(side, f / FPS)
      take.add(performer.update(0).pose)
    }
    if (hand.loop) take.close()
    return take.tracks(`Hands: ${hand.label}`, HAND_JOINTS, false)
  }
  const found = info ? null : poseFor(id, rig)
  if (!info && !found) return null
  const take = new Take(rig, drape)
  if (!info) {
    const still = copyPose(found!)
    standIn(stance, rig, still, { l: true, r: true })
    drape?.step(0, matricesOf(rig, still))
    take.add(still)
    take.add(still)
    return take.tracks(id)
  }
  await performer.play(id, { fade: 0 })
  for (const side of ['l', 'r'] as Side[]) await performer.hand(side, spec.motion.hands[side], 0)
  performer.finish()
  const frames = Math.max(1, Math.round(info.duration * FPS))
  // one round before the first picture lets head and feet settle into the loop
  const lead = info.loop ? Math.min(frames, FPS * 2) : 0
  performer.seek(info.loop ? info.duration - lead / FPS : 0)
  for (let f = -lead; f <= frames; f++) {
    if (f % 20 === 0) await pause(signal)
    const { pose, planted } = performer.update(f === -lead ? 0 : 1 / FPS)
    if (f < 0 && !drape) continue
    standIn(stance, rig, pose, planted)
    drape?.step(1 / FPS, matricesOf(rig, pose))
    if (f >= 0) take.add(pose)
  }
  if (info.loop) take.close()
  return take.tracks(info.label)
}

async function pause(signal?: AbortSignal): Promise<void> {
  await breathe()
  signal?.throwIfAborted()
}

/** The pose for taking measures and binding other things: arms away from the body. */
export function restClip(rig: Rig): ModelAnimation {
  const take = new Take(rig)
  take.add(restPose(rig))
  take.add(restPose(rig))
  return take.tracks('Rest pose')
}

/** Skin matrices of a pose, for writers that need the posed surface. */
export const matricesOf = (rig: Rig, pose: Pose): Float32Array<ArrayBuffer> => Float32Array.from(skinMatrices(rig, solvePose(rig, pose)))
