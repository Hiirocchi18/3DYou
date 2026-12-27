/**
 * Hands that cloth or the other arm hides: in a pocket, or under the arm that lies over it. The body fit only knows
 * where such an arm ends in the picture. Here the arm is bent a little, so that every part of the hand lies in front of
 * the body where the photo shows skin, and below the surface where it shows cloth.
 */
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { BONE, BONES, PARENT, TWISTS, type Rig, type Side, type WorldPose } from '@/body/skeleton'
import { distanceTo, samplePlane, type Plane } from '@/core/image'
import { lerp, levenbergMarquardt, smoothstep } from '@/core/linalg'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import { across, add, cross, dot, len, mix3, mul, qBasis, qFromVector, qInv, qMul, qToVector, qUnit, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import type { Reading } from '@/photo/types'
import { handInPocket } from './arms'
import { signedDistance } from './evidence'
import { fingersOf, looseBends, readHand } from './hands'
import { project } from './human'

/** Landmarks of the pose: wrist, little finger, index finger and thumb of the left hand. The right ones follow each. */
const WRIST = 15
/** The marks of a hand on its four long fingers, beyond the knuckles. */
const FINGER_MARKS = [6, 7, 8, 10, 11, 12, 14, 15, 16, 18, 19, 20]
/** Half the thickness of a hand at each of its 21 marks, in metres. */
const THICK = Float64Array.from({ length: 21 }, (_, i) => (i === 0 ? 0.02 : i % 4 === 1 ? 0.013 : 0.008))
/** Side of the picture around the hand, in pixels and in metres. */
const PIXELS = 256
const METRES = 0.64

/** What the photo shows at a place: shares of skin, of cloth, of things that are held, and of what does not belong to the person. */
interface Shown {
  skin: Plane
  cloth: Plane
  /** Things in the hand. */
  held: Plane
  mask: Plane
}

/** A square of the photo with the grid that everything here is measured on. */
interface Window {
  camera: PhotoCamera
  /** Pixels per metre at the hand. */
  scale: number
  shown: Shown
}

/** Pixels of the view, from pixels of the photo. */
const inView = ({ body }: Reading, x: number, y: number): [number, number] => {
  const k = body.size / (2 * body.crop.half)
  return [(x - body.crop.cx + body.crop.half) * k, (y - body.crop.cy + body.crop.half) * k]
}

const skinAt = ({ body }: Reading, u: number, v: number) => samplePlane(body.classes.bodySkin, u, v)

/** Whether the photo shows cloth at a pixel. */
const clothIn = (reading: Reading) => (x: number, y: number) => {
  const [u, v] = inView(reading, x, y)
  const cloth = samplePlane(reading.body.classes.clothes, u, v)
  return cloth > 0.5 && cloth > skinAt(reading, u, v)
}

/**
 * Whether cloth hides this hand, wholly or but for the thumb. A hand that was found is hidden when its long fingers all
 * lie where the photo shows cloth. One that was not found is, when the photo shows cloth beyond its wrist but skin beside it,
 * or when nothing of it is to be seen although its arm is.
 */
export function isTucked(reading: Reading, side: Side, ppm: number): boolean {
  const clothAt = clothIn(reading)
  const marks = reading.hands[side]
  if (marks) return FINGER_MARKS.filter((i) => clothAt(marks[i * 3], marks[i * 3 + 1])).length > 10
  const [wrist, pinky, index, thumb] = [0, 2, 4, 6].map((i) => reading.pose[WRIST + i + (side === 'l' ? 0 : 1)])
  // a hand behind the back is further away than the hips
  if (wrist.world[2] > 0.03) return false
  if (handInPocket(reading.pose, side, reading.body, reading, ppm)) return true
  if ([pinky, index, thumb].filter((p) => clothAt(p.x, p.y)).length < 2) return false
  let skin = 0
  let all = 0
  const r = 0.07 * ppm
  for (let j = -8; j <= 8; j++)
    for (let i = -8; i <= 8; i++) {
      if (i * i + j * j > 64) continue
      all++
      if (skinAt(reading, ...inView(reading, wrist.x + (i * r) / 8, wrist.y + (j * r) / 8)) > 0.5) skin++
    }
  return skin > 0.03 * all
}

/** How well the network thinks to see the wrist of a hand behind the body at most, and how much further away than the hips it puts it, in metres. */
const UNSEEN = 0.35
const BEHIND = 0.025

/** Whether a hand rests on the back or on the back of the hips: it was not found, and the photo shows clothes where it should be. */
export function isBehind(reading: Reading, side: Side): boolean {
  if (reading.hands[side]) return false
  const [wrist, ...fingers] = [0, 2, 4, 6].map((i) => reading.pose[WRIST + i + (side === 'l' ? 0 : 1)])
  const clothAt = clothIn(reading)
  return wrist.world[2] > BEHIND && wrist.visibility < UNSEEN && fingers.filter((p) => clothAt(p.x, p.y)).length > 1
}

function windowAt(reading: Reading, mask: Plane, camera: PhotoCamera, at: Vec3): Window {
  const [x, y] = project(camera, at)
  const scale = PIXELS / METRES
  const k = (scale * -at[2]) / camera.focal
  const small: PhotoCamera = { width: PIXELS, height: PIXELS, focal: camera.focal * k, cx: (camera.cx - x) * k + PIXELS / 2, cy: (camera.cy - y) * k + PIXELS / 2 }
  const cut = (plane: Plane): Plane => ({
    width: PIXELS,
    height: PIXELS,
    data: Float32Array.from({ length: PIXELS * PIXELS }, (_, i) => samplePlane(plane, ...inView(reading, x + ((i % PIXELS) + 0.5 - PIXELS / 2) / k, y + (Math.floor(i / PIXELS) + 0.5 - PIXELS / 2) / k))),
  })
  return { camera: small, scale, shown: { skin: cut(reading.body.classes.bodySkin), cloth: cut(reading.body.classes.clothes), held: cut(reading.body.classes.other), mask: cut(mask) } }
}

/** The bone that a place of the skin mostly follows. The middle of an arm follows bones that share its twist. */
const boneAt = ({ skinBones }: BodyModel, v: number) => BONES[skinBones[v * 4]] ?? TWISTS[skinBones[v * 4] - BONES.length][0]

/** Half the width of a limb at some shares of the way between two joints, in metres. */
function widthsOf(model: BodyModel, posed: Float32Array, from: Vec3, to: Vec3, limb: RegExp, shares: number[]): number[] {
  const axis = sub(to, from)
  const sums = shares.map(() => [0, 1e-9])
  for (let v = 0; v < SKIN_VERTS; v++) {
    if (!limb.test(boneAt(model, v))) continue
    const at = sub([posed[v * 3], posed[v * 3 + 1], posed[v * 3 + 2]], from)
    const t = dot(at, axis) / dot(axis, axis)
    shares.forEach((share, k) => {
      if (Math.abs(t - share) > 0.08) return
      sums[k][0] += len(sub(at, mul(axis, t)))
      sums[k][1]++
    })
  }
  return sums.map(([sum, count]) => sum / count)
}

/** Triangles of the skin on both hands and arms, or on neither. Every triangle belongs to the bone of its first corner. */
function trianglesOf(model: BodyModel, triangles: ArrayLike<number>, wanted: (bone: string) => boolean): Uint32Array {
  const kept: number[] = []
  const on = Uint8Array.from({ length: SKIN_VERTS }, (_, v) => (wanted(boneAt(model, v)) ? 1 : 0))
  for (let t = 0; t < triangles.length; t += 3) if (on[triangles[t]]) kept.push(triangles[t], triangles[t + 1], triangles[t + 2])
  return Uint32Array.from(kept)
}

/** Camera depth (z, negative) of the nearest or the farthest surface per pixel, NaN where there is none. */
function surfaceOf(camera: PhotoCamera, points: Float32Array, triangles: Uint32Array, far = false): Plane {
  const seen = projectPoints(camera, points)
  const most = 10
  if (far) for (let i = 2; i < seen.length; i += 3) seen[i] = seen[i] === 0 ? 0 : most - seen[i]
  const { inverse } = renderDepth(seen, triangles, PIXELS, PIXELS)
  return { ...inverse, data: inverse.data.map((v) => (v === 0 ? NaN : -1 / (far ? most - v : v))) }
}

/** Lets a surface go on beside itself, slowly falling away from the camera: clothes are wider than the body in them. */
function goOn(surface: Plane, scale: number): Plane {
  const data = surface.data.slice()
  const { width: w, height: h } = surface
  const take = (i: number, from: number, far: number) => {
    const z = data[from] - (0.4 * far) / scale
    if (!Number.isNaN(z) && !(data[i] >= z)) data[i] = z
  }
  const known = surface.data.map((z) => (Number.isNaN(z) ? 0 : 1))
  for (const back of [false, true])
    for (let k = 0; k < w * h; k++) {
      const i = back ? w * h - 1 - k : k
      if (known[i]) continue
      const s = back ? 1 : -1
      const [x, y] = [i % w, Math.floor(i / w)]
      const [side, line] = [x + s >= 0 && x + s < w, y + s >= 0 && y + s < h]
      if (side) take(i, i + s, 1)
      if (line) take(i, i + s * w, 1)
      if (line && side) take(i, i + s * w + s, Math.SQRT2)
      if (line && x - s >= 0 && x - s < w) take(i, i + s * w - s, Math.SQRT2)
    }
  return { ...surface, data }
}

export interface TuckInput {
  model: BodyModel
  reading: Reading
  camera: PhotoCamera
  mask: Plane
  rig: Rig
  /** Skin of the fitted body in camera space, and its triangles. */
  posed: Float32Array
  triangles: ArrayLike<number>
  ppm: number
  /** The hand lies behind the body and not in a pocket. */
  behind?: boolean
}

const ARM = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/

/** Knobs of the arm: turn of the upper arm, bend and twist of the elbow, turn of the wrist, curl of the fingers, bend and spread of the thumb. */
const SPREAD = [0.2, 0.25, 0.2, 0.5, 0.45, 0.35, 0.12, 0.25, 0.35, 0.25, 0.25]
const KNOBS = SPREAD.length

/** Changes arm, hand and fingers of `world` in place for a hand that is hidden, by cloth, by the other arm or by the body. */
export function tuckHand({ model, reading, camera, mask, rig, posed, triangles, ppm, behind = false }: TuckInput, world: WorldPose, side: Side): void {
  const [shoulder, elbow, wrist] = ['upperarm', 'lowerarm', 'hand'].map((n) => BONE[`${n}_${side}`])
  const { camera: cam, scale, shown } = windowAt(reading, mask, camera, world.p[wrist])
  const other = side === 'l' ? 'r' : 'l'
  const trunk = goOn(surfaceOf(cam, posed, trianglesOf(model, triangles, (b) => !ARM.test(b)), behind), scale)
  const limb = trianglesOf(model, triangles, (b) => ARM.test(b) && b.endsWith(`_${other}`))
  const over = surfaceOf(cam, posed, limb, true)
  const arm: Plane = { ...over, data: over.data.map((z) => (Number.isNaN(z) ? 0 : 1)) }
  // metres to the other arm and to the person
  const toArm = distanceTo(arm, 0.5)
  const toPerson = distanceTo(shown.mask, 0.5)

  const marks = reading.hands[side]
  const p0 = WRIST + (side === 'l' ? 0 : 1)
  const seen = [0, 2, 4, 6].map((i) => reading.pose[p0 + i])
  const bases = armsThrough(world, side, depthAt(trunk, PIXELS / 2, PIXELS / 2) - (behind ? 0.08 : 0))
  let base = bases[0]
  const found = marks && readHand(rig, world, camera, marks, side)
  // the network makes up the fingers that it cannot see, but the thumb and its bends are right
  const bends = looseBends(rig, side, 0.6)
  if (found) bends.set(found.bends.subarray(4, 9), 4)
  const bent = Float64Array.from(bends)
  const [elbowAt, wristAt] = [project(camera, world.p[elbow]), project(camera, world.p[wrist])]
  const scratch: WorldPose = { q: [...world.q], p: [...world.p] }

  const place = (x: ArrayLike<number>): Vec3[] => {
    scratch.q[shoulder] = qMul(base.upper, qFromVector([x[0], x[1], x[2]]))
    scratch.q[elbow] = qMul(scratch.q[shoulder], qMul(base.bend, qFromVector([x[3], x[4], 0])))
    scratch.p[elbow] = add(scratch.p[shoulder], rotate(scratch.q[shoulder], rig.offset[elbow]))
    scratch.p[wrist] = add(scratch.p[elbow], rotate(scratch.q[elbow], rig.offset[wrist]))
    scratch.q[wrist] = qMul(scratch.q[elbow], qMul(rig.restLocal[wrist], qFromVector([x[5], x[6], x[7]])))
    // the thumb keeps its own bends, because it is often the one that can be seen
    for (let i = 9; i < bends.length; i++) bent[i] = bends[i] * Math.exp(x[8])
    bent[4] = bends[4] + x[9]
    bent[5] = bends[5] + x[10]
    return fingersOf(rig, scratch.q[wrist], scratch.p[wrist], bent, side, scratch, 1)
  }
  // under the other arm only if that lies over the hand already
  const under = !behind && [0, 5, 9, 17].some((i) => {
    const [u, v] = project(cam, place(new Float64Array(KNOBS))[i])
    return samplePlane(toArm, u, v) < 0.03 * scale
  })
  const patch = skinBeside(shown, project(cam, world.p[wrist]), reading.hands[other], camera, cam)

  const residuals = (x: Float64Array, out: Float64Array) => {
    const points = place(x)
    let n = 0
    for (let i = 0; i < KNOBS; i++) out[n++] = x[i] / SPREAD[i]
    const near = (at: Vec3, to: [number, number], sigma: number) => {
      const [u, v] = project(camera, at)
      out[n++] = (u - to[0]) / ppm / sigma
      out[n++] = (v - to[1]) / ppm / sigma
    }
    // whoever puts a hand on their back moves the elbow back as well
    out[n++] = behind ? Math.max(0, scratch.p[elbow][2] - scratch.p[shoulder][2] + 0.02) / 0.02 : 0
    near(scratch.p[elbow], elbowAt, 0.02)
    near(scratch.p[wrist], wristAt, 0.02)
    near(points[0], [seen[0].x, seen[0].y], 0.02 / Math.max(0.3, seen[0].visibility))
    if (marks) {
      for (let i = 1; i < 21; i++) {
        const at = inView(reading, marks[i * 3], marks[i * 3 + 1])
        near(points[i], [marks[i * 3], marks[i * 3 + 1]], skinAt(reading, ...at) > 0.5 ? 0.015 : 0.15)
      }
    } else [17, 5, 4].forEach((i, k) => near(points[i], [seen[k + 1].x, seen[k + 1].y], 0.05 / Math.max(0.3, seen[k + 1].visibility)))
    // the hand reaches everything that is seen of it
    for (const [u, v] of patch) {
      let least = Infinity
      const reach = (a: Vec3, b: Vec3, r: number) => {
        const [[ax, ay], [bx, by]] = [project(cam, a), project(cam, b)]
        const along = Math.min(1, Math.max(0, ((u - ax) * (bx - ax) + (v - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)))
        least = Math.min(least, Math.hypot(u - ax - along * (bx - ax), v - ay - along * (by - ay)) / scale - r)
      }
      reach(scratch.p[elbow], points[0], 0.025)
      reach(points[0], points[5], 0.018)
      reach(points[0], points[17], 0.018)
      for (const i of [1, 5, 9, 13, 17]) for (let k = 0; k < 3; k++) reach(points[i + k], points[i + k + 1], 0.009)
      out[n++] = Math.max(0, least) / 0.01
    }
    const surface = (at: Vec3, r: number) => {
      const [u, v] = project(cam, at)
      const skin = samplePlane(shown.skin, u, v)
      const cloth = samplePlane(shown.cloth, u, v)
      out[n++] = samplePlane(toPerson, u, v) / scale / 0.01
      const body = depthAt(trunk, u, v)
      const cover = under ? depthAt(over, u, v) : NaN
      // in front of the body where it is seen
      const ahead = Number.isNaN(body) || behind ? 0 : at[2] - body - r - 0.012
      let hidden = 0
      let loose = 0
      if (under) {
        hidden = Number.isNaN(cover) ? samplePlane(toArm, u, v) / scale + 0.01 : Math.max(0, at[2] - (cover - r - 0.01))
        loose = Math.min(0, ahead)
      } else if (!Number.isNaN(body)) {
        hidden = Math.max(0, at[2] - (body - r - 0.006))
        // flat along the body, not deep inside it, or on its back
        loose = Math.min(0, at[2] - (body - r - (behind ? 0.03 : 0.018)))
      }
      out[n++] = (skin * Math.min(0, ahead)) / 0.008
      out[n++] = (cloth * hidden) / 0.008
      out[n++] = (cloth * loose) / (under ? 0.03 : behind ? 0.1 : 0.05)
    }
    for (let i = 0; i < 21; i++) surface(points[i], THICK[i])
    // the middle of the palm and its edge
    surface(mix3(points[0], points[9], 0.6), 0.014)
    surface(mix3(points[0], points[17], 0.6), 0.013)
  }
  const count = KNOBS + 7 + (marks ? 40 : 6) + patch.length + 23 * 4
  const lower = Float64Array.from(SPREAD, (s) => -3 * s)
  const upper = Float64Array.from(SPREAD, (s) => 3 * s)
  const solve = (from: number[]) => levenbergMarquardt(residuals, from, count, { steps: new Float64Array(KNOBS).fill(4e-3), lower, upper, maxIterations: 40, damping: 1e-2, tolerance: 1e-4 })
  // the way into a pocket can lie on either side of the start
  const [best] = bases
    .flatMap((from) => {
      const seenTurn = found && qToVector(qMul(qInv(qMul(from.upper, qMul(from.bend, rig.restLocal[wrist]))), found.turn))
      return [...[0, 0.35, -0.35].map((bend): Vec3 => [bend, 0, 0]), ...(seenTurn ? [seenTurn] : [])].map((turn) => {
        base = from
        return { from, ...solve([0, 0, 0, 0, 0, ...turn, 0, 0, 0]) }
      })
    })
    .sort((a, b) => a.cost - b.cost)
  base = best.from
  place(best.x)
  for (let i = 0; i < BONES.length; i++)
    if (i === shoulder || hangsOn(i, shoulder)) {
      world.q[i] = qUnit(scratch.q[i])
      world.p[i] = scratch.p[i]
    }
}

/** Knobs of an arm whose hand is seen: turn of the upper arm, bend and twist of the elbow, turn of the wrist. */
const SETTLE = [0.08, 0.15, 0.08, 0.2, 0.4, 0.35, 0.35, 0.35]
/** A hand points the other way in depth than the network says when that explains the photo so much better. */
const OTHER_WAY = 0.6
/** How far a wrist bends, twists and leans to the side, in radians. */
const WRIST_RANGE = [0.7, 0.12, 0.28]
/** Cloth between the body and an arm that lies on it, in metres. */
const CLOTH = 0.012
/** The elbow is taken for one on the other side of the shoulder, in depth, only when that explains so much more. */
const OTHER_ELBOW = 0.7

/**
 * Moves the arm of a hand that was found so that the whole hand, and not only its wrist, lies where the photo shows it.
 * The body fit weighs hands little against everything else, and loose sleeves mislead it by some centimetres.
 */
export function settleHand({ model, reading, camera, mask, rig, posed, triangles, ppm }: TuckInput, world: WorldPose, side: Side): void {
  const found = reading.hands[side]
  if (!found) return
  const [shoulder, elbow, wrist] = ['upperarm', 'lowerarm', 'hand'].map((n) => BONE[`${n}_${side}`])
  const view = windowAt(reading, mask, camera, world.p[wrist])
  const { camera: cam, shown } = view
  const marks = onSkin(found, view, camera)
  const trunk = surfaceOf(cam, posed, trianglesOf(model, triangles, (b) => !ARM.test(b)))
  // a hand that points at the camera and one that points away from it look alike, and the network sometimes mixes them up
  const away = marks.map((v, i) => (i % 3 === 2 ? -v : v))
  // the network guesses the fingers that it draws beside the skin
  const trust = marks.map((_, i) => (i < 21 ? 0.5 + 0.5 * smoothstep(0.1, 0.5, samplePlane(shown.skin, ...toWindow(found, i, view, camera))) : 0))
  const ways = [marks, away].map((from) => readHand(rig, world, camera, from, side, trust))
  let { bends, turn, sure } = ways[0]
  const arms = armsThrough(world, side, depthAt(trunk, PIXELS / 2, PIXELS / 2))
  let { upper, bend } = arms[0]
  const [elbowAt, wristAt] = [elbow, wrist].map((bone) => project(camera, world.p[bone]))
  // the outline of a bare arm has told exactly where it lies, but not where along it the hand begins
  const fore = [wristAt[0] - elbowAt[0], wristAt[1] - elbowAt[1]]
  const long = Math.max(1e-6, Math.hypot(...fore))
  const bareAt = (shares: number[]) => shares.reduce((sum, t) => sum + smoothstep(0.4, 0.8, skinAt(reading, ...inView(reading, elbowAt[0] + fore[0] * t, elbowAt[1] + fore[1] * t))), 0) / shares.length
  const held = lerp(0.02, 0.003, bareAt([0, 0.12]))
  const aside = lerp(0.04, 0.003, bareAt([0.2, 0.35, 0.5, 0.65, 0.8]) * smoothstep(0.04, 0.12, long / ppm))
  // a sleeve does not tell exactly where the arm in it lies, but the arm does not reach beyond its outline
  const limbs = [
    { from: shoulder, to: elbow, shares: [0.5, 0.75, 1], name: new RegExp(`^upperarm.*_${side}$`) },
    { from: elbow, to: wrist, shares: [0.15, 0.4, 0.65, 0.9], name: new RegExp(`^lowerarm.*_${side}$`) },
  ].map((limb) => ({
    ...limb,
    widths: widthsOf(model, posed, world.p[limb.from], world.p[limb.to], limb.name, limb.shares),
    sleeve: limb.shares.map((t) => 1 - smoothstep(0.4, 0.8, skinAt(reading, ...inView(reading, ...project(camera, mix3(world.p[limb.from], world.p[limb.to], t)))))),
  }))
  const outside = limbs.some(({ sleeve }) => sleeve.some((s) => s > 0)) ? signedDistance(mask) : null
  // Of an arm whose hand and elbow are seen, the forearm between them is seen as well, also when it wears a sleeve. The upper arm
  // may go behind the chest, so there only its bare skin counts.
  const whole = smoothstep(0.5, 0.8, reading.pose[WRIST - 2 + (side === 'l' ? 0 : 1)].visibility)
  const before = limbs.map(({ from, sleeve }) => sleeve.map((s) => (from === elbow ? Math.max(1 - s, whole) : 1 - s)))
  const pixel = (2 * reading.body.crop.half) / reading.body.size / ppm
  const scratch: WorldPose = { q: [...world.q], p: [...world.p] }
  const place = (x: ArrayLike<number>): Vec3[] => {
    scratch.q[shoulder] = qMul(upper, qFromVector([x[0], x[1], x[2]]))
    scratch.q[elbow] = qMul(scratch.q[shoulder], qMul(bend, qFromVector([x[3], x[4], 0])))
    scratch.p[elbow] = add(scratch.p[shoulder], rotate(scratch.q[shoulder], rig.offset[elbow]))
    scratch.p[wrist] = add(scratch.p[elbow], rotate(scratch.q[elbow], rig.offset[wrist]))
    // the hand keeps its turn in the photo while the arm below it moves
    scratch.q[wrist] = qMul(turn, qFromVector([x[5], x[6], x[7]]))
    return fingersOf(rig, scratch.q[wrist], scratch.p[wrist], bends, side, scratch, 1)
  }
  const residuals = (x: Float64Array, out: Float64Array) => {
    const points = place(x)
    let n = 0
    for (let i = 0; i < SETTLE.length; i++) out[n++] = x[i] / SETTLE[i]
    const [eu, ev] = project(camera, scratch.p[elbow])
    out[n++] = (eu - elbowAt[0]) / ppm / held
    out[n++] = (ev - elbowAt[1]) / ppm / held
    const [wu, wv] = project(camera, scratch.p[wrist])
    out[n++] = ((wu - wristAt[0]) * fore[1] - (wv - wristAt[1]) * fore[0]) / long / ppm / aside
    for (const [j, { from, to, shares, widths, sleeve }] of limbs.entries()) {
      const [a, b] = [scratch.p[from], scratch.p[to]]
      const [[au, av], [bu, bv]] = [project(camera, a), project(camera, b)]
      const l = Math.max(1e-6, Math.hypot(bu - au, bv - av))
      shares.forEach((share, k) => {
        const at = mix3(a, b, share)
        const [u, v] = project(camera, at)
        // an arm that is seen lies in front of the body
        const body = depthAt(trunk, ...project(cam, at))
        out[n++] = Number.isNaN(body) ? 0 : (before[j][k] * Math.min(0, at[2] - body - widths[k] - CLOTH)) / 0.01
        for (const way of [-1, 1]) {
          const r = way * widths[k] * ppm
          out[n++] = !outside ? 0 : (sleeve[k] * Math.max(0, samplePlane(outside, ...inView(reading, u - ((bv - av) / l) * r, v + ((bu - au) / l) * r)) * pixel)) / 0.004
        }
      })
    }
    const local = qToVector(qMul(qInv(qMul(scratch.q[elbow], rig.restLocal[wrist])), scratch.q[wrist]))
    for (let c = 0; c < 3; c++) out[n++] = local[c] / WRIST_RANGE[c]
    points.forEach((at, i) => {
      const [u, v] = project(camera, at)
      out[n++] = ((u - marks[i * 3]) * sure[i]) / ppm / 0.012
      out[n++] = ((v - marks[i * 3 + 1]) * sure[i]) / ppm / 0.012
      // what is seen lies in front of the body
      const near = project(cam, at)
      const body = depthAt(trunk, ...near)
      out[n++] = Number.isNaN(body) ? 0 : (samplePlane(shown.skin, ...near) * Math.min(0, at[2] - body - THICK[i] - 0.004)) / 0.008
    })
  }
  const limit = Float64Array.from(SETTLE, (s) => 4 * s)
  const attempt = (way: (typeof ways)[number], arm: Arm) => {
    ;({ bends, turn, sure } = way)
    ;({ upper, bend } = arm)
    return { way, arm, ...levenbergMarquardt(residuals, new Float64Array(SETTLE.length), SETTLE.length + 6 + 3 * 7 + 21 * 3, { steps: new Float64Array(SETTLE.length).fill(3e-3), lower: limit.map((v) => -v), upper: limit, maxIterations: 40, damping: 1e-2, tolerance: 1e-4 }) }
  }
  const tries = ways.map((way) => attempt(way, arms[0]))
  let best = tries[1].cost < OTHER_WAY * tries[0].cost ? tries[1] : tries[0]
  // a photo hardly tells whether an elbow is before or behind the shoulder, but a forearm that would go through the body does
  if (arms[1]) {
    const other = attempt(best.way, arms[1])
    if (other.cost < OTHER_ELBOW * best.cost) best = other
  }
  ;({ bends, turn } = best.way)
  ;({ upper, bend } = best.arm)
  place(best.x)
  for (let i = 0; i < BONES.length; i++)
    if (i === shoulder || hangsOn(i, shoulder)) {
      world.q[i] = qUnit(scratch.q[i])
      world.p[i] = scratch.p[i]
    }
}

/** The place of a mark in the square around the hand. */
const toWindow = (marks: Float32Array, i: number, { camera: cam }: Window, camera: PhotoCamera): [number, number] => {
  const k = cam.focal / camera.focal
  return [(marks[i * 3] - camera.cx) * k + cam.cx, (marks[i * 3 + 1] - camera.cy) * k + cam.cy]
}

/**
 * The marks of a hand, those beside it moved onto it: the network draws fingers that lie behind each other next to each
 * other, on the clothes or on the background. Fingers behind a thing that is held stay where they are.
 */
function onSkin(marks: Float32Array, view: Window, camera: PhotoCamera): Float32Array {
  const { camera: cam, scale, shown } = view
  // half a finger inside the edge of the skin
  const inner = distanceTo({ ...shown.skin, data: shown.skin.data.map((v) => 1 - v) }, 0.5)
  const k = cam.focal / camera.focal
  const out = marks.slice()
  const reach = Math.ceil(0.03 * scale)
  for (let i = 1; i < 21; i++) {
    const [u, v] = toWindow(marks, i, view, camera)
    if (samplePlane(shown.skin, u, v) > 0.5 || samplePlane(shown.held, u, v) > 0.3) continue
    let least = reach
    for (let y = Math.max(0, Math.floor(v) - reach); y <= Math.min(PIXELS - 1, Math.floor(v) + reach); y++)
      for (let x = Math.max(0, Math.floor(u) - reach); x <= Math.min(PIXELS - 1, Math.floor(u) + reach); x++) {
        const far = Math.hypot(x + 0.5 - u, y + 0.5 - v)
        if (far >= least || inner.data[y * PIXELS + x] < 0.005 * scale) continue
        least = far
        out[i * 3] = (x + 0.5 - cam.cx) / k + camera.cx
        out[i * 3 + 1] = (y + 0.5 - cam.cy) / k + camera.cy
      }
  }
  return out
}

interface Arm {
  /** World rotation of the upper arm, and the forearm seen from it. */
  upper: Quat
  bend: Quat
}

/**
 * The arm as it is, and the one that looks the same in the picture but whose elbow is as far behind the shoulder as it
 * was in front, or the other way round. A photo hardly tells these two apart; where the hand has to be does.
 */
function armsThrough(world: WorldPose, side: Side, ground: number): Arm[] {
  const [shoulder, elbow, wrist] = ['upperarm', 'lowerarm', 'hand'].map((n) => BONE[`${n}_${side}`])
  const now: Arm = { upper: world.q[shoulder], bend: qMul(qInv(world.q[shoulder]), world.q[elbow]) }
  const [s, e, w] = [shoulder, elbow, wrist].map((b) => world.p[b])
  const other: Vec3 = [e[0], e[1], 2 * s[2] - e[2]]
  const upper = unit(sub(other, s))
  const at = add(s, mul(upper, len(sub(e, s))))
  // along the line of sight through the wrist, as far from the elbow as the forearm is long
  const sight = mul(w, 1 / -w[2])
  const fore = len(sub(w, e))
  const middle = dot(at, sight) / dot(sight, sight)
  const left = fore ** 2 - len(sub(mul(sight, middle), at)) ** 2
  const root = Math.sqrt(Math.max(0, left) / dot(sight, sight))
  const goal = -(Number.isNaN(ground) ? w[2] : ground + 0.03)
  const far = Math.abs(middle - root - goal) < Math.abs(middle + root - goal) ? middle - root : middle + root
  const lower = unit(sub(mul(sight, far), at))
  const hinge = cross(upper, lower)
  if (len(hinge) < 0.1) return [now]
  const frame = (y: Vec3): Quat => {
    const x = across(hinge, y)
    return qBasis(x, y, cross(x, y))
  }
  return [now, { upper: frame(upper), bend: qMul(qInv(frame(upper)), frame(lower)) }]
}

/** Whether a bone moves when another one is turned. */
export const hangsOn = (bone: number, from: number): boolean => PARENT[bone] >= 0 && (PARENT[bone] === from || hangsOn(PARENT[bone], from))

/** The surface at a place, or NaN beside it. */
function depthAt({ data }: Plane, u: number, v: number): number {
  const [x, y] = [Math.floor(u), Math.floor(v)]
  if (x < 1 || y < 1 || x >= PIXELS - 1 || y >= PIXELS - 1) return NaN
  const [fx, fy] = [u - x, v - y]
  const i = y * PIXELS + x
  // finite differences see the slope of the surface
  const smooth = (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + PIXELS] * (1 - fx) + data[i + PIXELS + 1] * fx) * fy
  return Number.isNaN(smooth) ? data[i] : smooth
}

/** Places of the skin that is seen within a hand's length of the wrist and does not belong to the other hand. */
function skinBeside({ skin }: Shown, [wx, wy]: [number, number], otherHand: Float32Array | null, camera: PhotoCamera, cam: PhotoCamera): [number, number][] {
  const out: [number, number][] = []
  const k = cam.focal / camera.focal
  const step = 7
  const reach = (0.1 * PIXELS) / METRES
  for (let y = step >> 1; y < PIXELS; y += step)
    for (let x = step >> 1; x < PIXELS; x += step) {
      if (skin.data[y * PIXELS + x] < 0.6 || Math.hypot(x - wx, y - wy) > reach) continue
      let theirs = false
      if (otherHand) for (let i = 0; i < 21 && !theirs; i++) theirs = Math.hypot((otherHand[i * 3] - camera.cx) * k + cam.cx - x, (otherHand[i * 3 + 1] - camera.cy) * k + cam.cy - y) < (0.045 * PIXELS) / METRES
      if (!theirs) out.push([x + 0.5, y + 0.5])
    }
  return out
}
