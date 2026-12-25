/**
 * What the photo says about arms of which the pose network is not sure: one that stands out beside the body, such as a black
 * sleeve on a dark wall, and one at the outline of the body whose hand is nowhere, because it is in a pocket.
 */
import { samplePlane } from '@/core/image'
import type { PosePoint, View } from '@/photo/types'

type Parts = Pick<View, 'crop' | 'size' | 'matte' | 'classes'>
type Side = 'l' | 'r'
type Spot = [number, number]
type Photo = { width: number; height: number }

/** How sure the network has to be of a hand before it is looked for in the cut-out at all. */
const HINTED = 0.3
/** Metres beside the trunk from which on a sleeve cannot be a part of a coat, and the share of a forearm that has to be there. */
const BESIDE = 0.05
const MOSTLY = 0.6
/** Shares from which on a place belongs to the person, and below which it is the background. */
const [THERE, GONE] = [0.5, 0.3]
/** Metres around an elbow at which the outline of its sleeve is looked for, and the least from the middle of the trunk. */
const RIM = [0.03, 0.12]
const ASIDE = 0.08
/** People seen from the side hide the arm that is further away: width of the shoulders against the length of the trunk. */
const PROFILE = 0.3
/** Hands that the network sees less than this are not in the picture. */
const NOWHERE = 0.3

const first = (side: Side) => (side === 'l' ? 0 : 1)
const spot = (p: PosePoint): Spot => [p.x, p.y]
const middle = (a: PosePoint, b: PosePoint): Spot => [(a.x + b.x) / 2, (a.y + b.y) / 2]

/** How surely a pixel of the photo shows the person, by the cut-out or by the kinds of things in it. */
function shownAt({ crop, size, matte, classes }: Parts, [x, y]: Spot): number {
  const k = size / (2 * crop.half)
  const [u, v] = [(x - crop.cx + crop.half) * k, (y - crop.cy + crop.half) * k]
  if (u < 0 || v < 0 || u > size || v > size) return 0
  return Math.max(samplePlane(matte, u, v), samplePlane(classes.clothes, u, v) + samplePlane(classes.bodySkin, u, v) + samplePlane(classes.other, u, v))
}

/** Distance to the trunk between shoulders and hips, 0 inside. */
function besideTrunk(pose: PosePoint[], [x, y]: Spot): number {
  const corners = [11, 12, 24, 23].map((i) => spot(pose[i]))
  let [inside, least] = [false, Infinity]
  corners.forEach(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
    const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / Math.max(1e-6, (bx - ax) ** 2 + (by - ay) ** 2)))
    least = Math.min(least, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)))
  })
  return inside ? 0 : least
}

/** Whether something of the person fills the place where the network has a forearm beside the body. */
export function armBeside(pose: PosePoint[], side: Side, view: Parts, pixelsPerMetre: number): boolean {
  const k = first(side)
  const [elbow, wrist, little, fore] = [13, 15, 17, 19].map((i) => pose[i + k])
  if (wrist.visibility < HINTED) return false
  const [from, to, tip] = [spot(elbow), spot(wrist), middle(little, fore)]
  const way = (a: Spot, b: Spot, t: number): Spot => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  // the elbow itself may still be in front of the coat
  const places = [...Array.from({ length: 12 }, (_, i) => way(from, to, 0.15 + (0.85 * i) / 11)), ...Array.from({ length: 4 }, (_, i) => way(to, tip, (i + 1) / 4))]
  const beside = places.filter((p) => besideTrunk(pose, p) > BESIDE * pixelsPerMetre)
  if (beside.length < MOSTLY * places.length) return false
  return beside.reduce((sum, p) => sum + shownAt(view, p), 0) > THERE * beside.length
}

/** Whether the outline of the person is the outside of this arm's sleeve, although the network does not see its hand. All of it has to be in the photo. */
export function armAtRim(pose: PosePoint[], side: Side, view: Parts, photo: Photo, pixelsPerMetre: number): boolean {
  const k = first(side)
  const [shoulder, elbow, wrist] = [11, 13, 15].map((i) => pose[i + k])
  const inside = ([x, y]: Spot) => x > 0 && y > 0 && x < photo.width && y < photo.height
  if (!inside(spot(elbow)) || !inside(spot(wrist))) return false
  const [top, bottom] = [middle(pose[11], pose[12]), middle(pose[23], pose[24])]
  const trunk = [bottom[0] - top[0], bottom[1] - top[1]]
  const long = Math.hypot(trunk[0], trunk[1])
  if (Math.hypot(pose[11].x - pose[12].x, pose[11].y - pose[12].y) < PROFILE * long) return false
  const along = Math.min(1, Math.max(0, ((elbow.x - top[0]) * trunk[0] + (elbow.y - top[1]) * trunk[1]) / long ** 2))
  const out = [elbow.x - top[0] - along * trunk[0], elbow.y - top[1] - along * trunk[1]]
  const far = Math.hypot(out[0], out[1])
  if (far < ASIDE * pixelsPerMetre) return false
  // a left arm that the network has on the right is not one that is seen
  if (out[0] * (shoulder.x - top[0]) + out[1] * (shoulder.y - top[1]) <= 0) return false
  let rims = 0
  for (const back of [0, 0.15, 0.3]) {
    const at: Spot = [elbow.x + (shoulder.x - elbow.x) * back, elbow.y + (shoulder.y - elbow.y) * back]
    const beyond = (metres: number): Spot => [at[0] + (out[0] / far) * metres * pixelsPerMetre, at[1] + (out[1] / far) * metres * pixelsPerMetre]
    if ((shownAt(view, at) + shownAt(view, beyond(-0.02))) / 2 < THERE) continue
    for (let d = RIM[0]; d <= RIM[1] && inside(beyond(d)); d += 0.01)
      if (shownAt(view, beyond(d)) < GONE) {
        rims++
        break
      }
  }
  return rims > 1
}

/** Whether the network has no idea where a hand is although its arm is there, and nothing but cloth is where it thinks it is. */
export function handInPocket(pose: PosePoint[], side: Side, view: Parts, photo: Photo, pixelsPerMetre: number): boolean {
  const k = first(side)
  const marks = [15, 17, 19, 21].map((i) => pose[i + k])
  if (marks.some((p) => p.visibility > NOWHERE)) return false
  const onCloth = marks.filter((p) => {
    const s = view.size / (2 * view.crop.half)
    const [u, v] = [(p.x - view.crop.cx + view.crop.half) * s, (p.y - view.crop.cy + view.crop.half) * s]
    return u > 0 && v > 0 && u < view.size && v < view.size && samplePlane(view.classes.clothes, u, v) > THERE
  })
  return onCloth.length > 2 && armAtRim(pose, side, view, photo, pixelsPerMetre)
}

/** Degrees that a hand can be turned away from its forearm in a photo, and the least length of a forearm, in metres, that says so. */
const [FOLDED, TOLD] = [115, 0.07]
/** Shares of a forearm and of an upper arm that have to be on the person where the photo is asked for them, and the metres from an elbow joint to the end of its sleeve. */
const [ALONG, ABOVE, TIP] = [0.8, 0.7, 0.03]

/**
 * No hand folds back onto its own forearm. Where the network's elbow says so, the elbow is somewhere else: at the end of the
 * sleeve that leaves the wrist beside the trunk. Returns that place, or null when the network's can be right or no other is seen.
 */
export function elbowOfHand(pose: PosePoint[], side: Side, hand: ArrayLike<number>, view: Parts, pixelsPerMetre: number, [upper, fore]: [number, number]): Spot | null {
  const k = first(side)
  const wrist: Spot = [hand[0], hand[1]]
  const fingers: Spot = [hand[27] - wrist[0], hand[28] - wrist[1]]
  /** Degrees between the hand and a forearm that comes from there. */
  const turn = ([x, y]: Spot) => {
    const [ax, ay] = [wrist[0] - x, wrist[1] - y]
    return (Math.acos(Math.min(1, Math.max(-1, (ax * fingers[0] + ay * fingers[1]) / (Math.hypot(ax, ay) * Math.hypot(...fingers) || 1)))) * 180) / Math.PI
  }
  const now = spot(pose[13 + k])
  if (Math.hypot(now[0] - wrist[0], now[1] - wrist[1]) < TOLD * pixelsPerMetre || turn(now) < FOLDED) return null
  const shoulder = spot(pose[11 + k])
  const cover = (from: Spot, to: Spot) => {
    let sum = 0
    for (let i = 1; i <= 10; i++) sum += shownAt(view, [from[0] + ((to[0] - from[0]) * i) / 10, from[1] + ((to[1] - from[1]) * i) / 10])
    return sum / 10
  }
  let [best, most]: [Spot | null, number] = [null, 0]
  for (let degrees = 0; degrees < 360; degrees += 6)
    for (let long = TOLD; long <= fore; long += 0.01) {
      const out = (metres: number): Spot => [wrist[0] + Math.cos((degrees * Math.PI) / 180) * metres * pixelsPerMetre, wrist[1] + Math.sin((degrees * Math.PI) / 180) * metres * pixelsPerMetre]
      const at = out(long)
      const bend = turn(at)
      const score = long - 0.05 * (bend / 90) ** 2
      if (score <= most || bend > 0.8 * FOLDED || besideTrunk(pose, at) < BESIDE * pixelsPerMetre) continue
      if (Math.hypot(at[0] - shoulder[0], at[1] - shoulder[1]) > 1.15 * upper * pixelsPerMetre) continue
      if (shownAt(view, out(long + TIP)) > THERE && cover(wrist, at) >= ALONG && cover(shoulder, at) >= ABOVE) [best, most] = [at, score]
    }
  return best
}
