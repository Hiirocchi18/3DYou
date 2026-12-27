/**
 * What the performer has to know about a body beyond its joints: where it touches the ground, how far the
 * skin is from the bones, and which places hands rest on. Measured from the resting mesh when there is
 * one, otherwise scaled from an average body.
 */
import type { FittedGarment } from '@/avatar/types'
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { BONE, BONE_COUNT, BONES, makeRig, PARENT, SIDES, TWISTS, type Rig, type Side } from '@/body/skeleton'
import { add, dist, dot, len, mul, qInv, qMul, rotate, sub, unit, type Vec3 } from '@/core/vec'

/** An ellipsoid in the frame of a bone. */
export interface Blob {
  bone: number
  centre: Vec3
  radius: Vec3
}

export interface Figure {
  rig: Rig
  /** Outermost skin points of each bone, in its frame, for contact with the ground. Empty where it never matters. */
  hull: Vec3[][]
  /** Places that hands touch, in the order of PLACES. */
  places: Blob[]
  /** Slices of trunk and thighs that arms stay out of. */
  trunk: Blob[]
  /** Centre of the palm's skin in the hand frame. */
  palm: Record<Side, Vec3>
  /** Wrist to middle knuckle. */
  hand: number
  /** Half the distance between the hip joints. */
  hips: number
  /** Thickness of the arm at elbow, wrist and palm, as radii. */
  arm: [elbow: number, wrist: number, palm: number]
  /** Smallest angle between a hanging arm and the vertical at which it clears hips and trunk. */
  hang: number
  /** Skin of the hands with the bone that moves each point, to measure how thick the fingers are. */
  handSkin?: Record<Side, { positions: Float32Array; bones: number[] }> & { thickness: number[] }
}

/** The skin of a body at rest: positions with four bones and weights each. */
export interface Skin {
  count: number
  positions: ArrayLike<number>
  bones: ArrayLike<number>
  weights: ArrayLike<number>
}

const PLACES: [bone: string, from: string[]][] = [
  ['head', ['head']],
  ['spine_03', ['spine_02', 'spine_03']],
  ['pelvis', ['pelvis', 'spine_01']],
  ['thigh_l', ['thigh_l']],
  ['thigh_r', ['thigh_r']],
  ['upperarm_l', ['upperarm_l']],
  ['upperarm_r', ['upperarm_r']],
]
/** The place on a side's own arm, which its hand never touches. */
export const OWN_ARM: Record<Side, number> = { l: 5, r: 6 }

const finger = /^(thumb|index|middle|ring|pinky)_/
export const TOUCH = {
  footL: ['foot_l', 'ball_l'],
  footR: ['foot_r', 'ball_r'],
  handL: BONES.filter((n) => n === 'hand_l' || (finger.test(n) && n.endsWith('_l'))),
  handR: BONES.filter((n) => n === 'hand_r' || (finger.test(n) && n.endsWith('_r'))),
  body: ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head', 'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'thigh_l', 'thigh_r'],
}
export type TouchGroup = keyof typeof TOUCH
const TOUCH_IDS = Object.fromEntries(Object.entries(TOUCH).map(([k, names]) => [k, names.map((n) => BONE[n])])) as Record<TouchGroup, number[]>

/** Height of the lowest skin point of a group of bones. */
export function lowest(figure: Figure, world: { q: ArrayLike<number>[]; p: ArrayLike<number>[] }, group: TouchGroup): number {
  let low = Infinity
  for (const i of TOUCH_IDS[group]) {
    const q = world.q[i]
    const x = 2 * (q[0] * q[1] + q[3] * q[2])
    const y = 1 - 2 * (q[0] * q[0] + q[2] * q[2])
    const z = 2 * (q[1] * q[2] - q[3] * q[0])
    const base = world.p[i][1]
    const hull = figure.hull[i]
    for (let k = 0; k < hull.length; k++) {
      const h = x * hull[k][0] + y * hull[k][1] + z * hull[k][2] + base
      if (h < low) low = h
    }
  }
  return low
}

const directions = (detail: number): Vec3[] => {
  const list: Vec3[] = []
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (Math.abs(x) + Math.abs(y) + Math.abs(z) >= 1 && Math.abs(x) + Math.abs(y) + Math.abs(z) <= detail) list.push(unit([x, y, z]))
  return list
}
const FINE = directions(3)
const COARSE = directions(1)

const share = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))] ?? 0
const ascending = (a: number, b: number) => a - b

/** The bone that moves each skin vertex most. Twist helpers count as their limb. */
export function mainBones({ count, bones, weights }: Skin): Uint8Array {
  const out = new Uint8Array(count)
  const sums = new Float32Array(BONE_COUNT)
  for (let v = 0; v < count; v++) {
    let best = 0
    for (let k = 0; k < 4; k++) {
      const b = bones[v * 4 + k]
      const i = b < BONE_COUNT ? b : BONE[TWISTS[b - BONE_COUNT][1]]
      sums[i] += weights[v * 4 + k]
      if (sums[i] > sums[best]) best = i
    }
    out[v] = best
    for (let k = 0; k < 4; k++) {
      const b = bones[v * 4 + k]
      sums[b < BONE_COUNT ? b : BONE[TWISTS[b - BONE_COUNT][1]]] = 0
    }
  }
  return out
}

const SLICES = 9
const TRUNK = ['pelvis', 'spine_01', 'spine_02', 'spine_03']

export function measureFigure(rig: Rig, skin: Skin, main = mainBones(skin)): Figure {
  const J = rig.joints
  const by: number[][] = Array.from({ length: BONE_COUNT }, () => [])
  for (let v = 0; v < skin.count; v++) by[main[v]].push(v)
  const at = (v: number): Vec3 => [skin.positions[v * 3], skin.positions[v * 3 + 1], skin.positions[v * 3 + 2]]
  const local = (bone: number) => {
    const back = qInv(rig.rest[bone])
    const origin = J[BONES[bone]]
    return (v: number) => rotate(back, sub(at(v), origin))
  }

  const touching = new Set(Object.values(TOUCH_IDS).flat())
  const hull = by.map((list, bone) => {
    if (!list.length || !touching.has(bone)) return []
    const points = list.map(local(bone))
    const picked = new Set<number>()
    for (const d of finger.test(BONES[bone]) ? COARSE : FINE) {
      let best = 0
      let far = -Infinity
      points.forEach((p, k) => {
        const s = dot(p, d)
        if (s > far) {
          far = s
          best = k
        }
      })
      picked.add(best)
    }
    return [...picked].map((k) => points[k])
  })

  const box = (bone: number, vertices: number[], cut: number): Blob => {
    const to = local(bone)
    const axes: number[][] = [[], [], []]
    for (const v of vertices) to(v).forEach((x, c) => axes[c].push(x))
    const range = axes.map((a) => {
      a.sort(ascending)
      return [share(a, cut), share(a, 1 - cut)]
    })
    return { bone, centre: range.map(([a, b]) => (a + b) / 2) as Vec3, radius: range.map(([a, b]) => Math.max(1e-3, (b - a) / 2)) as Vec3 }
  }
  const places = PLACES.map(([bone, from]) => box(BONE[bone], from.flatMap((n) => by[BONE[n]]), 0.02))

  // trunk: horizontal slices from the hip joints to just below the armpits, each tied to the nearest spine bone
  const trunk: Blob[] = []
  const slice = (vertices: number[], bone: number, low: number, high: number) => {
    const list = vertices.filter((v) => {
      const y = skin.positions[v * 3 + 1]
      return y >= low && y < high
    })
    if (list.length < 6) return
    const blob = box(bone, list, 0.01)
    const half = (high - low) / 2
    // the box measured along the bone is uneven where the mesh is, so the height comes from the slice itself
    const joint = J[BONES[bone]]
    blob.centre[1] = rotate(qInv(rig.rest[bone]), [blob.centre[0], (low + high) / 2 - joint[1], 0])[1]
    blob.radius[1] = half * 3.2
    trunk.push(blob)
  }
  const torso = [...TRUNK, 'thigh_l', 'thigh_r'].flatMap((n) => by[BONE[n]])
  const low = J.thigh_l[1] - 0.02 * rig.leg
  const high = Math.min(J.upperarm_l[1], J.upperarm_r[1]) - 0.1 * rig.leg
  for (let i = 0; i < SLICES; i++) {
    const a = low + ((high - low) * i) / SLICES
    const b = low + ((high - low) * (i + 1)) / SLICES
    const middle = (a + b) / 2
    const bone = [...TRUNK].reverse().find((n) => J[n][1] <= middle) ?? 'pelvis'
    slice(torso, BONE[bone], a, b)
  }
  for (const s of SIDES) {
    const thigh = BONE[`thigh_${s}`]
    const top = J[`thigh_${s}`][1]
    const bottom = J[`calf_${s}`][1]
    for (let i = 0; i < 3; i++) slice(by[thigh], thigh, bottom + ((top - bottom) * (i + 1)) / 5, bottom + ((top - bottom) * (i + 2)) / 5)
  }

  const palm = {} as Record<Side, Vec3>
  let hand = 0
  let palmDepth = 0
  for (const s of SIDES) {
    const bone = BONE[`hand_${s}`]
    const length = dist(J[`middle_01_${s}`], J[`hand_${s}`])
    hand = Math.max(hand, length)
    const depths = by[bone]
      .map(local(bone))
      .filter((p) => Math.abs(p[0]) < length * 0.2 && p[1] > length * 0.55 && p[1] < length * 0.95 && p[2] > 0)
      .map((p) => p[2])
      .sort(ascending)
    palmDepth = depths.length ? share(depths, 0.8) : length * 0.15
    palm[s] = [0, length * 0.75, palmDepth]
  }

  const fingers = (s: Side) => {
    const list = TOUCH_IDS[s === 'l' ? 'handL' : 'handR'].flatMap((b) => by[b])
    return { positions: Float32Array.from(list.flatMap(at)), bones: list.map((v) => main[v]) }
  }

  const radiusAt = (bone: string, next: string, from: number, to: number) => {
    const axis = sub(J[next], J[bone])
    const length = len(axis)
    const d = unit(axis)
    const r: number[] = []
    for (const v of by[BONE[bone]]) {
      const p = sub(at(v), J[bone])
      const t = dot(p, d) / length
      if (t > from && t < to) r.push(len(sub(p, mul(d, dot(p, d)))))
    }
    return share(r.sort(ascending), 0.5) || length * 0.13
  }
  const arm: Figure['arm'] = [radiusAt('lowerarm_l', 'hand_l', 0, 0.25), radiusAt('lowerarm_l', 'hand_l', 0.8, 1), palmDepth]

  const thickness = ['index', 'middle', 'ring', 'pinky', 'thumb'].map((f) => radiusAt(`${f}_02_l`, `${f}_03_l`, 0.1, 0.9))
  return { rig, hull, places, trunk, palm, hand, hips: Math.abs(J.thigh_l[0] - J.thigh_r[0]) / 2, arm, hang: hangAngle(rig, trunk, arm), handSkin: { l: fingers('l'), r: fingers('r'), thickness } }
}

/** Tilts a straight arm away from the body until it clears every slice. */
function hangAngle(rig: Rig, trunk: Blob[], arm: Figure['arm']): number {
  const shoulder = rig.joints.upperarm_l
  const reach = dist(rig.joints.upperarm_l, rig.joints.lowerarm_l) + dist(rig.joints.lowerarm_l, rig.joints.hand_l)
  let angle = 0
  for (const { bone, centre, radius } of trunk) {
    const c = add(rotate(rig.rest[bone], centre), rig.joints[BONES[bone]])
    const down = shoulder[1] - c[1]
    if (c[0] < -0.01 || down < reach * 0.25 || down > reach * 1.2) continue
    const need = c[0] + radius[0] + arm[1] - shoulder[0]
    angle = Math.max(angle, Math.atan2(need, down))
  }
  return angle
}

const mains = new WeakMap<BodyModel, Uint8Array>()

/** Clothes as the figure needs them: which bones carry which places of the cloth. */
export type Worn = Pick<FittedGarment, 'slot' | 'parts'>

/** Most points of cloth that are measured. Photo clothes have far more, and the shape shows in few. */
const CLOTH_POINTS = 9000
/** Cloth farther than this outside a thigh hangs, and gives way to a hand. */
const LOOSE = 0.04
const UNDER_CLOTH = [...TRUNK, 'thigh_l', 'thigh_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r'].map((n) => BONE[n])

/**
 * The body with the cloth on trunk, arms and thighs, so that hands rest on a coat and not inside it. Hands, feet and head
 * stay as they are: soles meet the ground by their own rule, and hats and glasses are nothing to lean on.
 */
function dressed(rig: Rig, skin: Skin, main: Uint8Array, worn: readonly Worn[]): { skin: Skin; main: Uint8Array } {
  const meshes = worn.filter(({ slot }) => slot === 'top' || slot === 'dress' || slot === 'outer' || slot === 'bottom').flatMap(({ parts }) => parts.map(({ mesh }) => mesh))
  const total = meshes.reduce((n, { positions }) => n + positions.length / 3, 0)
  if (!total) return { skin, main }
  const J = rig.joints
  const axes = SIDES.map((s) => ({ bone: BONE[`thigh_${s}`], from: J[`thigh_${s}`], along: unit(sub(J[`calf_${s}`], J[`thigh_${s}`])) }))
  const out = (axis: (typeof axes)[number], p: Vec3) => {
    const d = sub(p, axis.from)
    return len(sub(d, mul(axis.along, dot(d, axis.along))))
  }
  const thick = axes.map((axis) => {
    const list: number[] = []
    for (let v = 0; v < skin.count; v++) if (main[v] === axis.bone) list.push(out(axis, [skin.positions[v * 3], skin.positions[v * 3 + 1], skin.positions[v * 3 + 2]]))
    return share(list.sort(ascending), 0.95) + LOOSE
  })
  const hem = J.thigh_l[1] - 0.09 * rig.leg
  const step = Math.ceil(total / CLOTH_POINTS)
  const points: number[] = []
  const carriers: number[] = []
  for (const { positions, bones, weights } of meshes) {
    const own = mainBones({ count: positions.length / 3, positions, bones, weights })
    for (let v = 0; v < own.length; v += step) {
      if (!UNDER_CLOTH.includes(own[v])) continue
      const p: Vec3 = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
      const side = axes.findIndex(({ bone }) => bone === own[v])
      if (side >= 0 ? out(axes[side], p) > thick[side] : own[v] === BONE.pelvis && p[1] < hem) continue
      points.push(...p)
      carriers.push(own[v])
    }
  }
  const count = skin.count + carriers.length
  const joined = new Float32Array(count * 3)
  for (let i = 0; i < skin.count * 3; i++) joined[i] = skin.positions[i]
  joined.set(points, skin.count * 3)
  const all = new Uint8Array(count)
  all.set(main)
  all.set(carriers, skin.count)
  return { skin: { ...skin, count, positions: joined }, main: all }
}

/** Measures the parametric body. `positions` are its vertices at rest, as BodyModel.shape returns them. */
export function bodyFigure(rig: Rig, model: BodyModel, positions: ArrayLike<number>, worn: readonly Worn[] = []): Figure {
  const skin: Skin = { count: SKIN_VERTS, positions, bones: model.skinBones, weights: model.skinWeights }
  let main = mains.get(model)
  if (!main) mains.set(model, (main = mainBones(skin)))
  const whole = dressed(rig, skin, main, worn)
  return measureFigure(rig, whole.skin, whole.main)
}

/** The average body stretched onto other joints, for callers that have no mesh. */
export function scaleFigure(average: Figure, rig: Rig): Figure {
  const s = rig.leg / average.rig.leg
  const grow = (list: Blob[]) => list.map(({ bone, centre, radius }) => ({ bone, centre: mul(centre, s), radius: mul(radius, s) }))
  const hips = Math.abs(rig.joints.thigh_l[0] - rig.joints.thigh_r[0]) / 2
  const hull = average.hull.map((points, i) => {
    const foot = /^(foot|ball)_/.test(BONES[i])
    if (!foot) return points.map((p) => mul(p, s))
    // soles have to meet the ground exactly, and in these frames Z points down
    const depth = rig.joints[BONES[i]][1] / average.rig.joints[BONES[i]][1]
    return points.map((p): Vec3 => [p[0] * s, p[1] * s, p[2] * depth])
  })
  return {
    rig,
    hull,
    places: grow(average.places),
    trunk: grow(average.trunk),
    palm: { l: mul(average.palm.l, s), r: mul(average.palm.r, s) },
    hand: dist(rig.joints.middle_01_l, rig.joints.hand_l),
    hips,
    arm: average.arm.map((r) => r * s) as Figure['arm'],
    hang: average.hang,
  }
}

/** Plain numbers for the generated reference file. */
export interface StoredFigure extends Omit<Figure, 'rig' | 'handSkin'> {
  joints: Rig['joints']
  /** Null when the frames follow from the joints by the usual rule. */
  rest: Rig['rest'] | null
}

/** A rig whose resting frames are given instead of derived, for skeletons with straight elbows and fingers. */
export function rigWithFrames(joints: Rig['joints'], rest: Rig['rest']): Rig {
  const rig = makeRig(joints)
  return {
    ...rig,
    rest,
    restLocal: rest.map((q, i) => (PARENT[i] < 0 ? q : qMul(qInv(rest[PARENT[i]]), q))),
    offset: BONES.map((name, i) => (PARENT[i] < 0 ? rig.offset[0] : rotate(qInv(rest[PARENT[i]]), sub(joints[name], joints[BONES[PARENT[i]]])))),
  }
}

export function restoreFigure({ joints, rest, ...stored }: StoredFigure): Figure {
  return { ...stored, rig: rest ? rigWithFrames(joints, rest) : makeRig(joints) }
}
