/**
 * Which hand belongs to which arm. With crossed arms the pose network easily puts one arm onto the other. The hand
 * network looks for hands without knowing about arms, so it tells when that has happened, and where the arms end.
 */
import type { PosePoint } from './types'

export interface FoundHand {
  /** 21 points: x, y in photo pixels and relative depth. */
  points: Float32Array
  /** The network's guess of the person's own side, and how sure it is, 0..1. */
  side: Side
  score: number
}
export type Side = 'l' | 'r'
export type Hands = Record<Side, FoundHand | null>

/** Shoulder, elbow, wrist and the marks of the hand, of the person's left; the right ones follow each. */
const LEFT = [11, 13, 15, 17, 19, 21]
const marksOf = (side: Side) => LEFT.map((i) => (side === 'l' ? i : i + 1))
const other = (side: Side): Side => (side === 'l' ? 'r' : 'l')

/** Metres from the shoulder to the wrist that no arm exceeds. */
const REACH = 0.72
/** Metres between two networks' wrists of the same hand. */
const SAME = 0.1

/** Metres in the photo between a hand's wrist and a point of the pose. */
const apart = ({ points }: FoundHand, p: PosePoint, ppm: number) => Math.hypot(points[0] - p.x, points[1] - p.y) / ppm

/** Leaves one of every pair of detections that are the same hand: the surer one. */
export function eachOnce(found: FoundHand[], ppm: number): FoundHand[] {
  const kept: FoundHand[] = []
  for (const hand of [...found].sort((a, b) => b.score - a.score)) {
    const same = kept.some(({ points }) => {
      let sum = 0
      for (let i = 0; i < 21; i++) sum += Math.hypot(points[i * 3] - hand.points[i * 3], points[i * 3 + 1] - hand.points[i * 3 + 1]) / 21
      return sum < 0.05 * ppm
    })
    if (!same) kept.push(hand)
  }
  return kept
}

/** More than this speaks against a pose: hands away from its wrists, or both of them on the wrong side. */
export const DOUBT = 2.2

/**
 * Gives every hand to the arm it fits best, by the place of the wrist and by the side the network names. That name is
 * often wrong for one hand when its fingers are hidden, hardly ever for both. `cost` tells how badly pose and hands
 * agree.
 */
export function giveHands(pose: PosePoint[], found: FoundHand[], ppm: number): { hands: Hands; cost: number } {
  const against = (hand: FoundHand | null, side: Side) => {
    if (!hand) return 0
    const [shoulder, , wrist] = marksOf(side)
    if (apart(hand, pose[shoulder], ppm) > REACH) return Infinity
    return Math.min(2, apart(hand, pose[wrist], ppm) / 0.08) + (hand.side === side ? 0 : 1.5 * hand.score)
  }
  let least = Infinity
  let hands: Hands = { l: null, r: null }
  const choices = [null, ...found]
  for (const l of choices)
    for (const r of choices) {
      if (l && l === r) continue
      const left = found.filter((h) => h !== l && h !== r)
      const sum = against(l, 'l') + against(r, 'r') + left.reduce((n, h) => n + 4 * h.score, 0)
      if (sum < least) [least, hands] = [sum, { l, r }]
    }
  return { hands, cost: least }
}

/** The arms of one reading on the trunk of another. */
export function withArmsOf(pose: PosePoint[], arms: PosePoint[]): PosePoint[] {
  const middle = (p: PosePoint[], c: number) => (p[11].world[c] + p[12].world[c]) / 2
  const shift = [0, 1, 2].map((c) => middle(pose, c) - middle(arms, c))
  return pose.map((p, i) => (i < 11 || i > 22 ? p : { ...arms[i], world: arms[i].world.map((v, c) => v + shift[c]) as [number, number, number] }))
}

/** Hands without those that are not at the end of an arm of this pose, such as a friend's hand on the shoulder. */
export const ownHands = (pose: PosePoint[], hands: Hands, ppm: number): Hands => {
  const own = (side: Side) => (hands[side] && apart(hands[side], pose[marksOf(side)[2]], ppm) < SAME ? hands[side] : null)
  return { l: own('l'), r: own('r') }
}

/** Metres in the photo between a point and the straight line from a shoulder to a hand. */
function besideArm(p: PosePoint, shoulder: PosePoint, { points }: FoundHand, ppm: number): number {
  const line = [points[0] - shoulder.x, points[1] - shoulder.y]
  const along = Math.min(1, Math.max(0, ((p.x - shoulder.x) * line[0] + (p.y - shoulder.y) * line[1]) / (line[0] ** 2 + line[1] ** 2 || 1)))
  return Math.hypot(p.x - shoulder.x - along * line[0], p.y - shoulder.y - along * line[1]) / ppm
}

/**
 * Moves the arms of a pose to hands that were found elsewhere. Only when it is certain: the network has surely seen one
 * left and one right hand, and the wrists of the pose lie along these two arms. The elbow hangs where the length of
 * the arm allows; it is a guess, and says so in its visibility.
 */
export function reachFor(pose: PosePoint[], found: FoundHand[], ppm: number): PosePoint[] {
  const surely = (side: Side) => found.find((h) => h.side === side && h.score > 0.9 && apart(h, pose[marksOf(side)[0]], ppm) < REACH)
  const [l, r] = [surely('l'), surely('r')]
  if (!l || !r || [15, 16].some((i) => Math.min(besideArm(pose[i], pose[11], l, ppm), besideArm(pose[i], pose[12], r, ppm)) > 0.12)) return pose
  const hands = { l, r }
  const out = pose.map((p) => ({ ...p }))
  const length = (a: number, b: number) => Math.hypot(...pose[a].world.map((v, c) => v - pose[b].world[c]))
  for (const side of ['l', 'r'] as const) {
    const [shoulder, elbow, wrist, ...rest] = marksOf(side)
    const hand = hands[side]
    if (apart(hand, pose[wrist], ppm) < SAME) continue
    const [s, e, w] = [shoulder, elbow, wrist].map((i) => out[i])
    const by = [hand.points[0] - w.x, hand.points[1] - w.y]
    for (const i of [wrist, ...rest]) {
      out[i].x += by[0]
      out[i].y += by[1]
      out[i].world = [out[i].world[0] + by[0] / ppm, out[i].world[1] + by[1] / ppm, out[i].world[2]]
      out[i].visibility = 0.8
    }
    // the better known arm tells how long both are
    const mirrored = marksOf(other(side))
    const [upper, fore] = [Math.max(length(shoulder, elbow), length(mirrored[0], mirrored[1])), Math.max(length(elbow, wrist), length(mirrored[1], mirrored[2]))]
    const line = w.world.map((v, c) => v - s.world[c])
    const far = Math.max(0.05, Math.hypot(...line))
    const along = Math.min(upper, Math.max(-upper, (far * far + upper * upper - fore * fore) / (2 * far)))
    const bend = Math.sqrt(upper * upper - along * along)
    // down (y grows downwards in the photo), at right angles to the line from shoulder to wrist
    const [x, y, z] = line.map((v) => v / far)
    const down = [-x * y, 1 - y * y, -z * y]
    const steep = Math.hypot(...down)
    const aside = steep > 0.2 ? down.map((v) => v / steep) : [side === 'l' ? 1 : -1, 0, 0]
    e.world = s.world.map((v, c) => v + (along * line[c]) / far + bend * aside[c]) as [number, number, number]
    e.x = s.x + (e.world[0] - s.world[0]) * ppm
    e.y = s.y + (e.world[1] - s.world[1]) * ppm
    e.visibility = 0.25
  }
  return out
}
