import { describe, expect, it } from 'vitest'
import { plane } from '@/core/image'
import { hangUnseen, withoutImagined } from '@/fit/start'
import type { PosePoint, View } from '@/photo/types'

const PPM = 500

/** Somebody who faces the camera; the network has both hands on the chest. x right, y down, z away. */
function person(seen: { elbow: number; wrist: number }): PosePoint[] {
  const pose = Array.from({ length: 33 }, (): PosePoint => ({ x: 0, y: 0, world: [0, 0, 0], visibility: 1 }))
  const put = (i: number, x: number, y: number, z: number, visibility = 1) => (pose[i] = { x: 400 + x * PPM, y: 600 + y * PPM, world: [x, y, z], visibility })
  for (const [k, s] of [[0, 1], [1, -1]] as const) {
    put(11 + k, s * 0.18, -0.5, 0)
    put(13 + k, s * 0.3, -0.25, -0.05, k ? 1 : seen.elbow)
    put(15 + k, s * 0.1, -0.35, -0.2, k ? 1 : seen.wrist)
    for (const i of [17, 19, 21]) put(i + k, s * 0.05, -0.4, -0.2, k ? 1 : seen.wrist)
    put(23 + k, s * 0.1, 0, 0)
  }
  return pose
}
const none = { l: null, r: null }

describe('an arm that the photo does not show', () => {
  it('hangs down beside the body', () => {
    const pose = person({ elbow: 0.03, wrist: 0.49 })
    const out = hangUnseen(pose, none, PPM)
    const [shoulder, elbow, wrist, finger] = [11, 13, 15, 19].map((i) => out[i].world)
    expect(elbow[1] - shoulder[1]).toBeGreaterThan(0.2)
    expect(wrist[1] - elbow[1]).toBeGreaterThan(0.15)
    // outside the hips, the hand a little in front of the elbow
    expect(wrist[0]).toBeGreaterThan(0.18)
    expect(wrist[2]).toBeLessThan(elbow[2])
    expect(finger[2]).toBeLessThan(wrist[2])
    expect(out[15].visibility).toBeLessThan(0.3)
    // the marks in the photo go with it
    expect(out[15].y).toBeCloseTo(pose[11].y + (wrist[1] - shoulder[1]) * PPM, 3)
    // lengths stay those of the arm
    const long = (a: number[], b: number[]) => Math.hypot(...a.map((v, c) => v - b[c]))
    expect(long(shoulder, elbow)).toBeCloseTo(long(pose[11].world, pose[13].world), 4)
    // the other arm is seen
    expect(out[16]).toEqual(pose[16])
  })

  it('stays where the network has it when elbow, wrist or hand are seen', () => {
    for (const [seen, hands] of [[{ elbow: 0.6, wrist: 0.1 }, none], [{ elbow: 0.1, wrist: 0.8 }, none], [{ elbow: 0.1, wrist: 0.2 }, { l: new Float32Array(63), r: null }]] as const) {
      const pose = person(seen)
      expect(hangUnseen(pose, hands, PPM)).toBe(pose)
    }
  })
})

describe('an arm that the network makes up', () => {
  const SIZE = 100
  /** A photo of 800 x 1200 in which one part of the person fills everything. */
  const all = (what: keyof View['classes']) => {
    const classes = Object.fromEntries((['background', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'other'] as const).map((name) => [name, plane(SIZE, SIZE, name === what ? 1 : 0)])) as unknown as View['classes']
    return { crop: { cx: 400, cy: 600, half: 600 }, size: SIZE, classes }
  }

  it('does not count when the photo shows the face or the wall where it should be', () => {
    for (const what of ['faceSkin', 'background', 'hair'] as const) {
      const pose = person({ elbow: 0.94, wrist: 0.95 })
      const out = withoutImagined(pose, none, all(what), PPM)
      expect([13, 15, 19].map((i) => out[i].visibility < 0.1)).toEqual([true, true, true])
      // and hangs down then
      expect(hangUnseen(out, none, PPM)[15].world[1]).toBeGreaterThan(-0.1)
      expect(pose[15].visibility).toBe(0.95)
    }
  })

  it('counts when there is a sleeve, or when the hand network has found the hand', () => {
    const pose = person({ elbow: 0.94, wrist: 0.95 })
    expect(withoutImagined(pose, none, all('clothes'), PPM)).toBe(pose)
    expect(withoutImagined(pose, { l: new Float32Array(63), r: new Float32Array(63) }, all('faceSkin'), PPM)).toBe(pose)
  })
})
