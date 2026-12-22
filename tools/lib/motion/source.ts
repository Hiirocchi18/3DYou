/** The human rig of Mesh2Motion as a reference figure, and its clips in the canonical skeleton. */
import { readFileSync } from 'node:fs'
import { BONES, BONE, FINGERS, PARENT, restFrames, SIDES, type Joints, type Pose } from '@/body/skeleton'
import { across, add, cross, mul, qBasis, qDot, qInv, qMul, qUnit, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import { measureFigure, rigWithFrames, type Figure } from '@/motion/figure'
import { jointWorld, parseGlb, readAnimation, readJoints, type Joint } from './glb'

export const ASSETS = '.sources/mesh2motion-app/static/assets/'

export interface Mannequin {
  joints: Joint[]
  index: Map<string, number>
  figure: Figure
  /** From each joint's own axes to the anatomical frame. */
  frames: Quat[]
}

const rename = (n: string) => n.replace('_04_leaf', '_03').replace('ball_leaf', 'ball').replace('head_leaf', 'head')

export async function readMannequin(): Promise<Mannequin> {
  const joints = readJoints(await parseGlb(readFileSync(`${ASSETS}human/skeleton.glb`)))
  const world = jointWorld(joints)
  const index = new Map(joints.map((j, i) => [j.name, i]))
  const at = Object.fromEntries(joints.map((j, i) => [j.name, world.p[i]])) as Joints
  for (const s of SIDES) {
    for (const f of FINGERS) at[`${f}_tip_${s}`] = at[`${f}_04_leaf_${s}`]
    at[`toe_${s}`] = at[`ball_leaf_${s}`]
  }
  const keep = Object.fromEntries(Object.entries(at).filter(([name]) => name in BONE || /_tip_|toe_/.test(name))) as Joints
  // elbows, knees and fingers of this rig are straight at rest, so the bending axis comes from the joint's own X
  const rest = restFrames(keep)
  const frame = (y: Vec3, x: Vec3): Quat => {
    const along = unit(y)
    const side = across(x, along)
    return qBasis(side, along, cross(side, along))
  }
  const hinge = (name: string) => rotate(world.q[index.get(name)!], [1, 0, 0])
  for (const s of SIDES) {
    const elbow = hinge(`lowerarm_${s}`)
    rest[BONE[`upperarm_${s}`]] = frame(sub(keep[`lowerarm_${s}`], keep[`upperarm_${s}`]), elbow)
    rest[BONE[`lowerarm_${s}`]] = frame(sub(keep[`hand_${s}`], keep[`lowerarm_${s}`]), elbow)
    for (const f of FINGERS)
      if (f !== 'thumb')
        for (let i = 1; i <= 3; i++) {
          const name = `${f}_0${i}_${s}`
          rest[BONE[name]] = frame(sub(i < 3 ? keep[`${f}_0${i + 1}_${s}`] : keep[`${f}_tip_${s}`], keep[name]), hinge(name))
        }
  }
  const rig = rigWithFrames(keep, rest)

  const model = await parseGlb(readFileSync(`${ASSETS}human/model.glb`))
  const { attributes } = model.json.meshes[0].primitives[0]
  const names = model.json.skins[0].joints.map((n) => model.json.nodes[n].name)
  const bones = model.accessor(attributes.JOINTS_0).map((b) => BONE[rename(names[b])] ?? 0)
  const positions = model.accessor(attributes.POSITION)
  const figure = measureFigure(rig, { count: positions.length / 3, positions, bones, weights: model.accessor(attributes.WEIGHTS_0) })
  return { joints, index, figure, frames: BONES.map((n, i) => qMul(qInv(world.q[index.get(n)!]), rest[i])) }
}

export interface RawClip {
  duration: number
  frames: Pose[]
}

/** Samples a clip evenly, first and last moment included. */
export async function readClip(m: Mannequin, file: string, fps: number): Promise<RawClip> {
  const clip = readAnimation(await parseGlb(readFileSync(`${ASSETS}human/animations/${file}.glb`)))
  const n = Math.max(1, Math.round(clip.duration * fps))
  const frames: Pose[] = []
  for (let f = 0; f <= n; f++) {
    const world = jointWorld(m.joints, clip, (clip.duration * f) / n)
    const turn = BONES.map((name, i) => qMul(world.q[m.index.get(name)!], m.frames[i]))
    const hips = mul(add(world.p[m.index.get('thigh_l')!], world.p[m.index.get('thigh_r')!]), 0.5)
    const q = turn.map((t, i) => qUnit(PARENT[i] < 0 ? t : qMul(qInv(turn[PARENT[i]]), t)))
    if (f) q.forEach((x, i) => qDot(x, frames[f - 1].q[i]) < 0 && (q[i] = x.map((v) => -v) as Quat))
    frames.push({ hip: mul(hips, 1 / m.figure.rig.leg), q })
  }
  return { duration: clip.duration, frames }
}
