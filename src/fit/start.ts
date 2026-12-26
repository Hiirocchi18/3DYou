/** A first guess of the pose from the landmarks alone. */
import { BONE, BONES, FINGERS, PARENT, type Rig, type WorldPose } from '@/body/skeleton'
import { lerp, smoothstep } from '@/core/linalg'
import { across, add, cross, dot, len, mul, qBasis, qIdentity, qInv, qMul, rotate, slerp, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import type { PosePoint, View } from '@/photo/types'
import { armAtRim, armBeside, elbowOfHand } from './arms'

/** MediaPipe's world axes (x right, y down, z away) to camera space (x right, y up, z towards the viewer). */
export const toCamera = (p: PosePoint): Vec3 => [p.world[0], -p.world[1], -p.world[2]]

const MIRRORED = { l: 0, r: 1 } as const

/** Marks of limbs that hang or stand somewhere because nobody sees them have this visibility. The network's own numbers are never exactly that. */
export const MADE_UP = 0.1

/** How sure the network has to be of a wrist to be asked how far away its hand is. */
const SEEN_HAND = 0.5

/** Metres from the middle of an arm to that of a hand which lies on it. */
export const ON_ARM = 0.08

/** Lengths of the upper arm and the forearm as the network's marks have them. A foreshortened arm is too short there, so the longer one of both counts. */
function armLengths(pose: PosePoint[]): [upper: number, fore: number] {
  const long = (a: number, b: number) => len(sub(pose[a].world, pose[b].world))
  return [Math.max(long(11, 13), long(12, 14)), Math.max(long(13, 15), long(14, 16))]
}

/**
 * Puts the elbow of an arm whose hand was moved to where both the lengths of the arm and the photo allow it. Of two places that look
 * alike the one further `to` the front or the back is taken: hardly anybody holds a hand to the head with the elbow behind it.
 */
function bendArm(out: PosePoint[], side: 'l' | 'r', [upper, fore]: [upper: number, fore: number], pixelsPerMetre: number, to: 'front' | 'back'): void {
  const [s, e, w] = [11, 13, 15].map((i) => out[i + MIRRORED[side]])
  const reach = sub(w.world, s.world)
  const far = Math.max(0.05, len(reach))
  const axis = mul(reach, 1 / far)
  const share = Math.min(upper, Math.max(-upper, (far * far + upper * upper - fore * fore) / (2 * far)))
  const radius = Math.sqrt(upper * upper - share * share)
  const one = across([0, 1, 0], axis)
  const two = cross(axis, one)
  let least = Infinity
  for (let k = 0; k < 72; k++) {
    const turn = (k * Math.PI) / 36
    const at = add(add(s.world, mul(axis, share)), add(mul(one, radius * Math.cos(turn)), mul(two, radius * Math.sin(turn))))
    const miss = Math.hypot(at[0] - s.world[0] - (e.x - s.x) / pixelsPerMetre, at[1] - s.world[1] - (e.y - s.y) / pixelsPerMetre)
    const cost = miss + (to === 'back' ? 0.05 * Math.max(0, w.world[2] - at[2]) : 0.3 * Math.max(0, at[2] - w.world[2]))
    if (cost < least) [least, e.world] = [cost, at]
  }
}

/** Upper arm and forearm of most people against the trunk between shoulders and hips. */
const USUAL_ARM = [0.54, 0.5]

/** Metres beside the head, above it and below the chin within which a raised hand lies on the head or its hair. */
const NEAR_HEAD = { beside: 0.08, above: 0.12, below: 0.05 }
/** Metres from the middle of a finger to its skin, and beside the head over which its side turns away from the viewer. */
const [FINGER, TURNS] = [0.012, 0.02]
/** Fingertips of the hand network with the knuckles they hang on, and the knuckles that the pose network marks. */
const TIPS: [tip: number, knuckle: number, place: string][] = [[4, 5, 'index_01'], [8, 5, 'index_01'], [12, 9, 'middle_01'], [16, 13, 'ring_01'], [20, 17, 'pinky_01']]
const MARKED: [mark: number, place: string][] = [[17, 'pinky_01'], [19, 'index_01']]
/** Marks of the face network on the nose, the forehead, the chin and in front of the left and the right ear. */
export const NOSE = 1
export const EAR = { l: 454, r: 234 }
const [FOREHEAD, CHIN] = [10, 152]

/** Where a raised hand touches the head. */
export interface Touch {
  /** The knuckle of the finger that does. */
  place: string
  /** The ear on that side of the face. */
  ear: 'l' | 'r'
  /** Where between the nose, 0, and that ear, 1, the finger is in depth. */
  share: number
  /** Metres by which the knuckle is nearer to the camera than that place of the head. */
  ahead: number
}

/**
 * A hand that is raised to the head lies on it: in the hair, behind an ear, below the chin. Nothing in a photo tells the pose
 * network how far away it is, and mostly it has the hand 10 to 30 cm before the face. So the finger that is nearest to the head
 * gets the depth of the head there: that of the face, or of the ear when it is beside it.
 */
export function touchesOf(pose: PosePoint[], hands: { l: Float32Array | null; r: Float32Array | null }, face: { points: Float32Array } | null, pixelsPerMetre: number): { l: Touch | null; r: Touch | null } {
  if (!face) return { l: null, r: null }
  const { points } = face
  const [top, chin] = [FOREHEAD, CHIN].map((i) => [points[i * 3], points[i * 3 + 1]])
  const tall = Math.hypot(top[0] - chin[0], top[1] - chin[1])
  const up = [(top[0] - chin[0]) / tall, (top[1] - chin[1]) / tall]
  // aside and up in the photo, as the head is tilted
  const placeAt = (x: number, y: number) => [(x - chin[0]) * -up[1] + (y - chin[1]) * up[0], (x - chin[0]) * up[0] + (y - chin[1]) * up[1]]
  const marks = Array.from({ length: 468 }, (_, i) => placeAt(points[i * 3], points[i * 3 + 1]))
  const [least, most] = [Math.min(...marks.map((m) => m[0])), Math.max(...marks.map((m) => m[0]))]
  const touch = (side: 'l' | 'r'): Touch | null => {
    const k = MIRRORED[side]
    const hand = hands[side]
    if (pose[15 + k].visibility < SEEN_HAND) return null
    // `before`: metres by which the knuckle is nearer to the camera than the finger that touches
    const fingers = hand
      ? TIPS.map(([tip, knuckle, place]) => ({ at: placeAt(hand[tip * 3], hand[tip * 3 + 1]), before: (hand[tip * 3 + 2] - hand[knuckle * 3 + 2]) / pixelsPerMetre, place }))
      : MARKED.map(([i, place]) => ({ at: placeAt(pose[i + k].x, pose[i + k].y), before: 0, place }))
    const off = ([x, y]: number[]) => ({ beside: Math.max(0, least - x, x - most) / pixelsPerMetre, above: (y - tall) / pixelsPerMetre, below: -y / pixelsPerMetre })
    const far = ({ at }: { at: number[] }) => {
      const { beside, above, below } = off(at)
      return Math.hypot(beside, Math.max(0, above, below))
    }
    const finger = fingers.reduce((a, b) => (far(b) < far(a) ? b : a))
    const { beside, above, below } = off(finger.at)
    if (beside > NEAR_HEAD.beside || above > NEAR_HEAD.above || below > NEAR_HEAD.below) return null
    const away = (m: number[]) => Math.hypot(m[0] - finger.at[0], m[1] - finger.at[1])
    const mark = marks.reduce((best, m, i) => (away(m) < away(marks[best]) ? i : best), 0)
    const ear = finger.at[0] < (least + most) / 2 === marks[EAR.l][0] < marks[EAR.r][0] ? 'l' : 'r'
    const z = (i: number) => points[i * 3 + 2]
    const deep = (z(mark) - z(NOSE)) / (z(EAR[ear]) - z(NOSE) || 1)
    const aside = smoothstep(0, TURNS, beside)
    return { place: finger.place, ear, share: lerp(Math.min(1, Math.max(0, deep)), 1, aside), ahead: FINGER * (1 - aside) + finger.before }
  }
  return { l: touch('l'), r: touch('r') }
}

/** The marks of such hands and of their arms at the depth of the head as the pose network has it, for the start. */
export function handsAtHead(pose: PosePoint[], touches: { l: Touch | null; r: Touch | null }, pixelsPerMetre: number): PosePoint[] {
  const out = pose.map((p) => ({ ...p }))
  // an arm that is raised towards the camera is much foreshortened, and so may the other one be
  const middle = (i: number) => mul(add(pose[i].world, pose[i + 1].world), 0.5)
  const trunk = len(sub(middle(11), middle(23)))
  const lengths = armLengths(pose).map((v, i) => Math.max(v, USUAL_ARM[i] * trunk)) as [number, number]
  for (const side of ['l', 'r'] as const) {
    const touch = touches[side]
    if (!touch) continue
    const k = MIRRORED[side]
    const knuckle = (out[17 + k].world[2] + out[19 + k].world[2]) / 2
    const by = lerp(out[0].world[2], out[7 + MIRRORED[touch.ear]].world[2], touch.share) - touch.ahead - knuckle
    for (const i of [15, 17, 19, 21]) out[i + k].world = [out[i + k].world[0], out[i + k].world[1], out[i + k].world[2] + by]
    bendArm(out, side, lengths, pixelsPerMetre, 'front')
  }
  return out
}

/**
 * A hand that can be seen lies in front of an arm that it crosses. The pose network's sense of depth often has it the
 * other way round, and no later step finds the way through an arm. So the hand is brought to the front here, with its
 * elbow where both the lengths of the arm and the photo allow it.
 */
export function handsInFront(pose: PosePoint[], hands: { l: Float32Array | null; r: Float32Array | null }, pixelsPerMetre: number): PosePoint[] {
  const out = pose.map((p) => ({ ...p }))
  for (const side of ['l', 'r'] as const) {
    const hand = hands[side]
    if (!hand) continue
    const [mine, theirs] = side === 'l' ? [0, 1] : [1, 0]
    const w = out[15 + mine]
    let front = w.world[2]
    for (const [from, to] of [[11, 13], [13, 15]]) {
      const [a, b] = [out[from + theirs], out[to + theirs]]
      const line = [b.x - a.x, b.y - a.y]
      // wrist and middle knuckle
      for (const mark of [0, 9]) {
        const at = [hand[mark * 3] - a.x, hand[mark * 3 + 1] - a.y]
        const along = Math.min(1, Math.max(0, (at[0] * line[0] + at[1] * line[1]) / (line[0] ** 2 + line[1] ** 2 || 1)))
        // hands that hold each other can lie either way
        if (Math.hypot(at[0] - along * line[0], at[1] - along * line[1]) > 0.08 * pixelsPerMetre || (to === 15 && along > 0.8)) continue
        front = Math.min(front, a.world[2] + along * (b.world[2] - a.world[2]) - ON_ARM)
      }
    }
    if (front === w.world[2]) continue
    const by = front - w.world[2]
    for (const i of [15, 17, 19, 21]) out[i + mine].world = [out[i + mine].world[0], out[i + mine].world[1], out[i + mine].world[2] + by]
    bendArm(out, side, armLengths(pose), pixelsPerMetre, 'back')
  }
  return out
}

/** Elbows that would fold a hand back onto its own forearm go to where the photo has the end of the sleeve, see `elbowOfHand`. */
export function elbowsOfHands(pose: PosePoint[], hands: { l: Float32Array | null; r: Float32Array | null }, view: Pick<View, 'crop' | 'size' | 'matte' | 'classes'>, pixelsPerMetre: number): PosePoint[] {
  const long = (a: number, b: number) => Math.max(...[0, 1].map((k) => len(sub(pose[a + k].world, pose[b + k].world))))
  const [upper, fore] = [long(11, 13), long(13, 15)]
  let out = pose
  for (const side of ['l', 'r'] as const) {
    const hand = hands[side]
    const at = hand && elbowOfHand(pose, side, hand, view, pixelsPerMetre, [upper, fore])
    if (!hand || !at) continue
    const k = MIRRORED[side]
    if (out === pose) out = pose.map((p) => ({ ...p }))
    const [shoulder, elbow] = [pose[11 + k], pose[13 + k]]
    /** How much further from the viewer or nearer something is that looks shorter than it is. */
    const depth = (length: number, x: number, y: number) => Math.sqrt(Math.max(0, length * length - (x * x + y * y) / pixelsPerMetre ** 2))
    const [x, y] = [at[0] - shoulder.x, at[1] - shoulder.y]
    const back = depth(upper, x, y)
    const behind = elbow.world[2] < shoulder.world[2] ? -back : back
    const world: Vec3 = [shoulder.world[0] + x / pixelsPerMetre, shoulder.world[1] + y / pixelsPerMetre, shoulder.world[2] + behind]
    out[13 + k] = { ...elbow, x: at[0], y: at[1], world }
    // the forearm is the part in front: it hides the end of the sleeve
    const wrist: Vec3 = [world[0] + (hand[0] - at[0]) / pixelsPerMetre, world[1] + (hand[1] - at[1]) / pixelsPerMetre, world[2] - depth(fore, hand[0] - at[0], hand[1] - at[1])]
    const by = sub(wrist, pose[15 + k].world)
    for (const i of HAND_MARKS) out[i + k].world = add(pose[i + k].world, by)
  }
  return out
}

/** Share of a hand's or an elbow's surroundings that has to be skin, cloth or a thing, and their radius in metres. */
const [SHOWN, WIDE] = [0.3, 0.05]
/** Share of skin that a hand in front of clothes shows at least, and how sure the network has to be of an elbow to be believed without it. */
const [BARE, SURE] = [0.15, 0.5]

/**
 * The network can be sure of arms that are nowhere: at a wide hat it had a hand in front of the face, although the photo shows
 * the face there, and at a coat one in the air beside it. Marks without anything that can be an arm around them count as unseen.
 * It can also doubt an arm that is there, such as a black sleeve on a dark wall. The cut-out of the person then decides.
 * And no hand is better seen than its arm: at the end of one that is doubted, a hand on the chest without any skin is made up.
 */
export function withoutImagined(pose: PosePoint[], hands: { l: Float32Array | null; r: Float32Array | null }, view: Pick<View, 'crop' | 'size' | 'matte' | 'classes'>, pixelsPerMetre: number): PosePoint[] {
  const { crop, size, classes } = view
  const scale = size / (2 * crop.half)
  const radius = Math.max(2, WIDE * pixelsPerMetre * scale)
  const shown = (x: number, y: number, kinds: (keyof typeof classes)[] = ['bodySkin', 'clothes', 'other']) => {
    const [u, v] = [(x - crop.cx + crop.half) * scale, (y - crop.cy + crop.half) * scale]
    let [sum, count] = [0, 0]
    for (let j = Math.ceil(v - radius); j <= v + radius; j++)
      for (let i = Math.ceil(u - radius); i <= u + radius; i++) {
        if ((i - u) ** 2 + (j - v) ** 2 > radius * radius) continue
        count++
        if (i < 0 || j < 0 || i >= size || j >= size) continue
        const o = j * size + i
        for (const kind of kinds) sum += classes[kind].data[o]
      }
    return count ? sum / count : 0
  }
  const out = pose.map((p) => ({ ...p }))
  let changed = false
  for (const side of ['l', 'r'] as const) {
    if (hands[side]) continue
    const k = MIRRORED[side]
    const marks = HAND_MARKS.map((i) => out[i + k])
    const elbow = out[13 + k]
    if (armBeside(pose, side, view, pixelsPerMetre)) {
      if (elbow.visibility >= ELBOW_SEEN && marks[0].visibility >= WRIST_SEEN) continue
      changed = true
      elbow.visibility = Math.max(elbow.visibility, ELBOW_SEEN)
      for (const mark of marks) mark.visibility = Math.max(mark.visibility, WRIST_SEEN)
      continue
    }
    const [x, y] = [marks.reduce((sum, p) => sum + p.x, 0) / marks.length, marks.reduce((sum, p) => sum + p.y, 0) / marks.length]
    const madeUp = elbow.visibility < SURE && marks[0].visibility > elbow.visibility && shown(x, y, ['clothes']) > 0.5 && shown(x, y, ['bodySkin', 'faceSkin', 'other']) < BARE
    if (shown(x, y) >= SHOWN && !madeUp) continue
    changed = true
    for (const mark of marks) mark.visibility = Math.min(mark.visibility, 0.05)
    // an elbow at the edge of a sleeve is half in front of the wall
    if (shown(elbow.x, elbow.y) < SHOWN) elbow.visibility = Math.min(elbow.visibility, 0.05)
  }
  return changed ? out : pose
}
const HAND_MARKS = [15, 17, 19, 21]

/** How surely a mark has to be seen for an arm to be where the network says. */
const [ELBOW_SEEN, WRIST_SEEN] = [0.3, 0.6]
/** Hands with less than this are not where the network has them. */
const NOT_THERE = 0.1
/** Lengths of a whole upper arm and forearm against the trunk. An arm that nobody sees is short in the network's pose, and the body would have to bend it. */
const [UPPER, FORE] = [0.6, 0.5]

/**
 * The network gives marks for every arm, also for one behind the body or below the edge of the photo, and then it may put
 * a hand on the chest that is not in the picture. An arm of which neither elbow nor hand is seen, or whose elbow is below that edge, hangs down, slightly bent,
 * unless the outline of the body is its sleeve: then only the hand is hidden. Below an elbow near the edge of the photo a forearm
 * whose hand is not in the picture hangs across that edge.
 */
export function hangUnseen(pose: PosePoint[], hands: { l: Float32Array | null; r: Float32Array | null }, view: Pick<View, 'crop' | 'size' | 'matte' | 'classes'>, photo: { width: number; height: number }, pixelsPerMetre: number): PosePoint[] {
  const inside = ({ x, y }: { x: number; y: number }) => x > 0 && y > 0 && x < photo.width && y < photo.height
  const open = (['l', 'r'] as const).filter((side) => !hands[side])
  const elbowSeen = ({ y, visibility }: PosePoint) => visibility >= ELBOW_SEEN && y < photo.height
  const unseen = open.filter((side) => !elbowSeen(pose[13 + MIRRORED[side]]) && pose[15 + MIRRORED[side]].visibility < WRIST_SEEN && !armAtRim(pose, side, view, photo, pixelsPerMetre))
  const cut = open.filter((side) => !unseen.includes(side) && pose[15 + MIRRORED[side]].visibility < NOT_THERE && inside(pose[15 + MIRRORED[side]]) && inside(pose[13 + MIRRORED[side]]))
  if (!unseen.length && !cut.length) return pose
  let changed = false
  const out = pose.map((p) => ({ ...p }))
  // the network's axes: x right, y down, z away from the viewer
  const middle = (a: number): Vec3 => mul(add(pose[a].world, pose[a + 1].world), 0.5)
  const trunk = len(sub(middle(23), middle(11)))
  const long = (a: number, b: number, share: number) => Math.max(share * trunk, ...[0, 1].map((k) => len(sub(pose[a + k].world, pose[b + k].world))))
  const [upper, fore] = [long(11, 13, UPPER), long(13, 15, FORE)]
  const down = unit(add([0, 1, 0], mul(unit(sub(middle(23), middle(11))), 0.5)))
  for (const side of [...unseen, ...cut]) {
    const k = MIRRORED[side]
    const whole = unseen.includes(side)
    const start = pose[(whole ? 11 : 13) + k]
    const aside = across(sub(pose[11 + k].world, pose[12 - k].world), down)
    const ahead = mul(cross(aside, down), side === 'l' ? -1 : 1)
    const place = (i: number, from: Vec3, forwards: number, sideways: number, length: number) => {
      const world = add(from, mul(unit(add(down, add(mul(ahead, forwards), mul(aside, sideways)))), length))
      const [right, below] = sub(world, start.world)
      out[i + k] = { world, x: start.x + right * pixelsPerMetre, y: start.y + below * pixelsPerMetre, visibility: MADE_UP }
      return world
    }
    const elbow = whole ? place(13, start.world, 0, 0.14, upper) : start.world
    const wrist = place(15, elbow, 0.22, 0.02, fore)
    if (!whole && inside(out[15 + k])) {
      // it would be in the picture, so it is somewhere behind the person
      out[15 + k] = { ...pose[15 + k] }
      continue
    }
    changed = true
    // little finger behind, forefinger and thumb in front: the palm looks at the thigh
    place(17, wrist, -0.2, 0, 0.09)
    place(19, wrist, 0.4, 0, 0.09)
    place(21, wrist, 0.9, 0, 0.05)
  }
  return changed ? out : pose
}

/** How surely a knee or an ankle has to be seen for a leg to be where the network says. */
const LEG_SEEN = 0.4
/** How far the legs of somebody who stands lie behind the line of the trunk at most, in radians. */
const HIP_BACK = 0.06

/**
 * The network also gives marks for legs below the edge of the photo, crossed or far behind the person. Legs, or lower legs, that
 * the photo does not show stand straight below the hips: whatever is made up has to be the plainest thing.
 */
export function standUnseen(pose: PosePoint[], { width, height }: { width: number; height: number }, pixelsPerMetre: number): PosePoint[] {
  const shown = (i: number) => pose[i].visibility >= LEG_SEEN && pose[i].x > 0 && pose[i].y > 0 && pose[i].x < width && pose[i].y < height
  const legs = (['l', 'r'] as const).map((side) => ({ k: MIRRORED[side], knee: shown(25 + MIRRORED[side]), ankle: shown(27 + MIRRORED[side]) }))
  if (legs.every(({ ankle }) => ankle)) return pose
  const out = pose.map((p) => ({ ...p }))
  const middle = (a: number): Vec3 => mul(add(pose[a].world, pose[a + 1].world), 0.5)
  const trunk = sub(middle(23), middle(11))
  const below = unit(trunk)
  const plumb = unit(add([0, 1, 0], mul(below, 0.35)))
  // x right in the photo, y down, z away: this is forwards for the person
  const forwards = unit(cross(plumb, across(sub(pose[23].world, pose[24].world), plumb)))
  // legs hardly bend backwards at the hip: below a trunk that leans back it is the camera that looks down, and they go on in its line
  const back = dot(below, forwards) - dot(plumb, forwards)
  const down = unit(add(plumb, mul(forwards, Math.max(0, back - HIP_BACK))))
  const left = across(sub(pose[23].world, pose[24].world), down)
  const ahead = cross(down, left)
  // proportions of an upright person against the trunk between shoulders and hips
  const [thigh, calf] = [0.86, 0.82].map((share) => share * len(trunk))
  for (const { k, knee, ankle } of legs) {
    if (ankle) continue
    const hip = pose[23 + k]
    if (!knee && !shown(23 + k)) out[23 + k] = { ...hip, visibility: MADE_UP }
    const outwards = k ? -1 : 1
    const place = (i: number, from: Vec3, way: Vec3, length: number, start: PosePoint = hip) => {
      const world = add(from, mul(unit(way), length))
      const [right, below] = sub(world, start.world)
      out[i + k] = { world, x: start.x + right * pixelsPerMetre, y: start.y + below * pixelsPerMetre, visibility: MADE_UP }
      return world
    }
    const bent = knee ? pose[25 + k].world : place(25, hip.world, add(down, mul(left, 0.04 * outwards)), thigh)
    // a lower leg hangs plumb, but no knee bends the wrong way: below a thigh that points backwards it points as far back
    const thighs = sub(bent, hip.world)
    const drop = Math.max(0.3 * len(thighs), dot(thighs, down))
    const way = add(add(down, mul(ahead, Math.min(0, dot(thighs, ahead) / drop) - 0.03)), mul(left, (0.4 * dot(thighs, left)) / drop))
    const foot = place(27, bent, way, calf, knee ? pose[25 + k] : hip)
    place(29, foot, sub(down, mul(ahead, 0.7)), 0.06, knee ? pose[25 + k] : hip)
    place(31, foot, add(add(mul(down, 0.4), ahead), mul(left, 0.15 * outwards)), 0.17, knee ? pose[25 + k] : hip)
  }
  return out
}

export function startPose(rig: Rig, pose: PosePoint[], hip: Vec3): WorldPose {
  const at = (i: number) => toCamera(pose[i])
  const side = (s: 'l' | 'r', left: number) => at(left + MIRRORED[s])
  const q: Quat[] = new Array(BONES.length)
  const hips = mul(add(at(23), at(24)), 0.5)
  const chest = mul(add(at(11), at(12)), 0.5)
  const up = unit(sub(chest, hips))

  const frame = (x: Vec3, y: Vec3): Quat => {
    const ax = across(x, y)
    return qBasis(ax, y, cross(ax, y))
  }
  const pelvis = frame(sub(at(23), at(24)), up)
  const ribs = frame(sub(at(11), at(12)), up)
  q[BONE.pelvis] = pelvis
  q[BONE.spine_01] = slerp(pelvis, ribs, 0.33)
  q[BONE.spine_02] = slerp(pelvis, ribs, 0.66)
  q[BONE.spine_03] = ribs
  // the face plane: ears give the sideways axis, the nose the direction it looks
  const ears = sub(at(7), at(8))
  const middle = mul(add(at(7), at(8)), 0.5)
  const ahead = sub(at(0), middle)
  const headX = unit(ears)
  const headZ = across(ahead, headX)
  // the nose sits about 12 degrees below the ears' level when the head is upright
  const level = qBasis(headX, cross(headZ, headX), headZ)
  const head = qMul(level, [Math.sin(-0.1), 0, 0, Math.cos(-0.1)])
  q[BONE.neck_01] = slerp(ribs, head, 0.45)
  q[BONE.head] = head

  for (const s of ['l', 'r'] as const) {
    q[BONE[`clavicle_${s}`]] = ribs
    const shoulder = side(s, 11)
    const elbow = side(s, 13)
    const wrist = side(s, 15)
    const pinky = side(s, 17)
    const index = side(s, 19)
    const upper = unit(sub(elbow, shoulder))
    const fore = unit(sub(wrist, elbow))
    const palm = unit(sub(mul(add(pinky, index), 0.5), wrist))
    const handX = across(s === 'l' ? sub(pinky, index) : sub(index, pinky), palm)
    // the elbow's own bend tells where its hinge is; a straight arm borrows the resting relation
    const bend = cross(upper, fore)
    const relaxed = rotate(ribs, rotate(rig.rest[BONE[`upperarm_${s}`]], [1, 0, 0]))
    const trust = Math.min(1, Math.max(0, (len(bend) - 0.15) / 0.3))
    const hinge = unit(add(mul(unit(bend), trust), mul(relaxed, 1 - trust)))
    q[BONE[`upperarm_${s}`]] = frame(hinge, upper)
    q[BONE[`lowerarm_${s}`]] = frame(hinge, fore)
    q[BONE[`hand_${s}`]] = qBasis(handX, palm, cross(handX, palm))

    const hipJoint = side(s, 23)
    const knee = side(s, 25)
    const ankle = side(s, 27)
    const heel = side(s, 29)
    const toe = side(s, 31)
    const thigh = unit(sub(knee, hipJoint))
    const shin = unit(sub(ankle, knee))
    const heading = unit(sub(toe, heel))
    // knees bend backwards: the hinge is at right angles to the foot's heading
    const kneeBend = cross(thigh, shin)
    const fromFoot = across(cross(thigh, heading), thigh)
    const footHinge = dot(fromFoot, rotate(pelvis, [1, 0, 0])) < 0 ? mul(fromFoot, -1) : fromFoot
    const bendTrust = Math.min(1, Math.max(0, (len(kneeBend) - 0.2) / 0.3))
    const legHinge = unit(add(mul(footHinge, 1 - bendTrust), mul(dot(kneeBend, footHinge) < 0 ? footHinge : unit(kneeBend), bendTrust)))
    q[BONE[`thigh_${s}`]] = frame(legHinge, thigh)
    q[BONE[`calf_${s}`]] = frame(legHinge, shin)
    const footX = across(rotate(q[BONE[`calf_${s}`]], [1, 0, 0]), heading)
    q[BONE[`foot_${s}`]] = qBasis(footX, heading, cross(footX, heading))
    q[BONE[`ball_${s}`]] = q[BONE[`foot_${s}`]]
    for (const f of FINGERS)
      for (let i = 1; i <= 3; i++) {
        const bone = BONE[`${f}_0${i}_${s}`]
        q[bone] = qMul(q[PARENT[bone]], rig.restLocal[bone])
      }
  }
  for (let i = 0; i < BONES.length; i++) q[i] ??= qIdentity()
  // positions follow from the rotations; only the pelvis is needed to encode the pose
  const p: Vec3[] = BONES.map(() => [0, 0, 0])
  p[0] = add(hip, rotate(q[0], rig.offset[0]))
  return { q, p }
}

/** Rotation of b seen from a. */
export const between = (a: Quat, b: Quat): Quat => qMul(qInv(a), b)
