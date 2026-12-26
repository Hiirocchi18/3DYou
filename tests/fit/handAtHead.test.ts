import { describe, expect, it } from 'vitest'
import { handsAtHead, touchesOf } from '@/fit/start'
import type { PosePoint } from '@/photo/types'
import { camera, person, PPM } from './standing'

const none = { l: null, r: null }
const [NOSE, EAR] = [-0.12, 0]

/** A face as the network marks it: an egg that the pose has at the same place, with its nose, chin and ears where they belong. */
function face() {
  const points = new Float32Array(478 * 3)
  const mark = (i: number, x: number, y: number, z: number) => points.set([camera.cx + x * PPM, camera.cy + y * PPM, z * PPM], i * 3)
  for (let i = 0; i < 468; i++) {
    const [up, around] = [((Math.floor(i / 26) + 0.5) / 18 - 0.5) * Math.PI, ((i % 26) / 25 - 0.5) * Math.PI]
    mark(i, 0.07 * Math.cos(up) * Math.sin(around), -0.69 + 0.095 * Math.sin(up), -0.1 * Math.cos(up) * Math.cos(around))
  }
  mark(1, 0, -0.68, -0.12)
  mark(10, 0, -0.785, -0.03)
  mark(152, 0, -0.595, -0.06)
  mark(454, 0.07, -0.7, 0)
  mark(234, -0.07, -0.7, 0)
  return { points }
}

/** The left hand raised so that its knuckles are at this place, 30 cm before where they belong. */
function raised(x: number, y: number): PosePoint[] {
  const pose = person([0.28, -0.62, -0.2], [x + 0.05, y + 0.07, -0.35])
  const put = (i: number, world: [number, number, number]) => (pose[i] = { x: camera.cx + world[0] * PPM, y: camera.cy + world[1] * PPM, world, visibility: 1 })
  put(17, [x + 0.01, y + 0.01, -0.36])
  put(19, [x, y, -0.37])
  return pose
}
const settled = (pose: PosePoint[]) => handsAtHead(pose, touchesOf(pose, none, face(), PPM), PPM)
const away = (a: PosePoint, b: PosePoint) => Math.hypot(...a.world.map((v, c) => v - b.world[c]))

describe('a hand that is raised to the head', () => {
  it('lies at the ear when it is beside the head, with its elbow in front of it where the photo has that', () => {
    const pose = raised(0.1, -0.7)
    const out = settled(pose)
    expect((out[17].world[2] + out[19].world[2]) / 2).toBeCloseTo(EAR, 2)
    // the hand stays as it is
    expect(out[15].world[2] - out[19].world[2]).toBeCloseTo(pose[15].world[2] - pose[19].world[2], 5)
    expect(out[15].world.slice(0, 2)).toEqual(pose[15].world.slice(0, 2))
    // the network has the forearm too short, which is longer than that against the trunk
    expect(away(out[11], out[13])).toBeCloseTo(0.27, 1)
    expect(away(out[13], out[15])).toBeGreaterThan(0.24)
    // the elbow stays in its place of the photo
    expect(Math.hypot(out[13].world[0] - pose[13].world[0], out[13].world[1] - pose[13].world[1])).toBeLessThan(0.05)
    expect(out[13].world[2]).toBeLessThan(out[15].world[2])
  })

  it('lies on the face when it is before it, and below the chin when that rests on it', () => {
    const cheek = settled(raised(0.03, -0.66))
    expect(cheek[19].world[2]).toBeLessThan(NOSE + 0.08)
    expect(cheek[19].world[2]).toBeGreaterThan(NOSE - 0.03)
    const chin = settled(raised(0, -0.57))
    expect(chin[19].world[2]).toBeCloseTo(-0.072, 1)
  })

  it('stays where the network has it when it waves beside the head or hangs down', () => {
    for (const [x, y] of [[0.25, -0.7], [0.05, -0.4]]) {
      const pose = raised(x, y)
      expect(settled(pose)).toEqual(pose)
    }
    const pose = raised(0.1, -0.7)
    expect(touchesOf(pose, none, null, PPM)).toEqual({ l: null, r: null })
  })
})
