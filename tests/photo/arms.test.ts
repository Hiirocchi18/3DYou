import { describe, expect, test } from 'vitest'
import { DOUBT, eachOnce, giveHands, ownHands, reachFor, withArmsOf, type FoundHand, type Side } from '@/photo/arms'
import type { PosePoint } from '@/photo/types'

const PPM = 500
/** A person facing the camera: their left is on the right of the photo. */
function standing(places: Record<number, [number, number]> = {}): PosePoint[] {
  const at: Record<number, [number, number]> = { 11: [0.18, 0], 12: [-0.18, 0], 13: [0.24, 0.28], 14: [-0.24, 0.28], 15: [0.26, 0.53], 16: [-0.26, 0.53], 23: [0.1, 0.5], 24: [-0.1, 0.5], ...places }
  for (const [mark, wrist] of [[17, 15], [18, 16], [19, 15], [20, 16], [21, 15], [22, 16]]) at[mark] = [at[wrist][0], at[wrist][1] + 0.08]
  return Array.from({ length: 33 }, (_, i) => {
    const [x, y] = at[i] ?? [0, 0]
    return { x: 500 + x * PPM, y: 300 + y * PPM, world: [x, y - 0.5, 0], visibility: 1 }
  })
}
const hand = (side: Side, x: number, y: number, score = 0.98): FoundHand => {
  const points = new Float32Array(63)
  for (let i = 0; i < 21; i++) points.set([500 + (x + (i % 5) * 0.01) * PPM, 300 + (y + 0.02 * (i / 5)) * PPM, 0], i * 3)
  return { points, side, score }
}
const metres = (p: PosePoint) => [(p.x - 500) / PPM, (p.y - 300) / PPM]

describe('hands and arms', () => {
  test('the same hand found twice counts once', () => {
    const found = eachOnce([hand('l', 0.26, 0.53, 0.7), hand('l', 0.27, 0.53, 0.9), hand('r', -0.26, 0.53)], PPM)
    expect(found.map((h) => h.score)).toEqual([0.98, 0.9])
  })

  test('one wrong name does not raise doubt when the wrist is close by', () => {
    const { hands, cost } = giveHands(standing(), [hand('r', 0.27, 0.54, 0.95), hand('r', -0.26, 0.52)], PPM)
    expect(cost).toBeLessThan(DOUBT)
    expect(hands.l?.points[0]).toBeCloseTo(500 + 0.27 * PPM)
    expect(hands.r?.points[0]).toBeCloseTo(500 - 0.26 * PPM)
  })

  test('both names wrong, or hands elsewhere, raise doubt', () => {
    expect(giveHands(standing(), [hand('r', 0.26, 0.53), hand('l', -0.26, 0.53)], PPM).cost).toBeGreaterThan(DOUBT)
    expect(giveHands(standing(), [hand('l', -0.1, 0.1), hand('r', 0.1, 0.1)], PPM).cost).toBeGreaterThan(DOUBT)
  })

  test("a friend's hand on the shoulder stays out", () => {
    const pose = standing()
    const { hands } = giveHands(pose, [hand('l', 0.26, 0.53), hand('r', -0.26, 0.53), hand('l', 0.17, -0.02)], PPM)
    expect(ownHands(pose, hands, PPM).l?.points[1]).toBeCloseTo(300 + 0.53 * PPM)
    // even when the own hand is in a pocket
    const pocket = giveHands(pose, [hand('l', 0.17, -0.02), hand('r', -0.26, 0.53)], PPM)
    expect(ownHands(pose, pocket.hands, PPM).l).toBeNull()
    expect(reachFor(pose, [hand('l', 0.17, -0.02), hand('r', -0.26, 0.53)], PPM)).toBe(pose)
  })

  test('arms move to hands that lie along them', () => {
    // the left arm reaches across, the right hand holds it; the network took the left forearm for the right one
    const pose = standing({ 13: [-0.03, 0.06], 14: [-0.2, 0.12], 15: [-0.12, 0.09], 16: [-0.3, 0.16] })
    const found = [hand('l', -0.34, 0.18), hand('r', -0.08, 0.06)]
    const moved = reachFor(pose, found, PPM)
    const [lx, ly] = metres(moved[15])
    const [rx, ry] = metres(moved[16])
    expect([lx, ly, rx, ry].map((v) => Math.round(v * 100))).toEqual([-34, 18, -8, 6])
    // the right elbow hangs below shoulder and hand
    expect(metres(moved[14])[1]).toBeGreaterThan(0.12)
    expect(moved[14].visibility).toBeLessThan(0.5)
    expect(giveHands(moved, found, PPM).cost).toBeLessThan(0.1)
  })

  test('arms of another look keep to the trunk of the first', () => {
    const first = standing()
    const again = standing({ 13: [0, 0.1] }).map((p) => ({ ...p, world: p.world.map((v) => v + 0.05) as [number, number, number] }))
    const mixed = withArmsOf(first, again)
    expect(mixed[13].x).toBeCloseTo(500)
    expect(mixed[13].world[0]).toBeCloseTo(0)
    expect(mixed[23]).toBe(first[23])
  })
})
