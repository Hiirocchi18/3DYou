import { describe, expect, it } from 'vitest'
import { plane } from '@/core/image'
import { hangUnseen, standUnseen, withoutImagined } from '@/fit/start'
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
const photo = { width: 800, height: 1200 }

const SIZE = 100
/** A photo of 800 x 1200 in which one part of the person fills everything. */
const all = (what: keyof View['classes']) => {
  const classes = Object.fromEntries((['background', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'other'] as const).map((name) => [name, plane(SIZE, SIZE, name === what ? 1 : 0)])) as unknown as View['classes']
  return { crop: { cx: 400, cy: 600, half: 600 }, size: SIZE, matte: plane(SIZE, SIZE, what === 'background' ? 0 : 1), classes }
}

describe('an arm that the photo does not show', () => {
  it('hangs down beside the body', () => {
    const pose = person({ elbow: 0.03, wrist: 0.49 })
    const out = hangUnseen(pose, none, all('background'), photo, PPM)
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
    // the forearm keeps its length, the upper arm gets that of an arm: the network has it shorter
    const long = (a: number[], b: number[]) => Math.hypot(...a.map((v, c) => v - b[c]))
    expect(long(shoulder, elbow)).toBeCloseTo(0.3, 2)
    expect(long(pose[11].world, pose[13].world)).toBeLessThan(0.29)
    expect(long(elbow, wrist)).toBeCloseTo(long(pose[13].world, pose[15].world), 4)
    // the other arm is seen
    expect(out[16]).toEqual(pose[16])
  })

  it('stays where the network has it when elbow, wrist or hand are seen', () => {
    for (const [seen, hands] of [[{ elbow: 0.6, wrist: 0.1 }, none], [{ elbow: 0.1, wrist: 0.8 }, none], [{ elbow: 0.1, wrist: 0.2 }, { l: new Float32Array(63), r: null }]] as const) {
      const pose = person(seen)
      expect(hangUnseen(pose, hands, all('background'), photo, PPM)).toBe(pose)
    }
  })

  it('hangs down when its elbow is below the edge of the photo, however sure the network is of it', () => {
    // a portrait that ends above the elbows, with a hand at the throat that is not there
    const cut = { width: 800, height: 470 }
    const pose = person({ elbow: 0.5, wrist: 0.16 })
    const out = hangUnseen(pose, none, all('clothes'), cut, PPM)
    expect(out[15].world[1]).toBeGreaterThan(-0.1)
    expect(out[15].y).toBeGreaterThan(cut.height)
    // one that goes out of the picture at the side is stretched out there
    const aside = pose.map((p, i) => (i === 13 ? { ...p, x: 900, y: 380 } : p))
    expect(hangUnseen(aside, none, all('clothes'), cut, PPM)[13]).toEqual(aside[13])
  })
})

describe('an arm that the network makes up', () => {
  it('does not count when the photo shows the face or the wall where it should be', () => {
    for (const what of ['faceSkin', 'background', 'hair'] as const) {
      const pose = person({ elbow: 0.94, wrist: 0.95 })
      const out = withoutImagined(pose, none, all(what), PPM)
      expect([13, 15, 19].map((i) => out[i].visibility < 0.1)).toEqual([true, true, true])
      // and hangs down then
      expect(hangUnseen(out, none, all(what), photo, PPM)[15].world[1]).toBeGreaterThan(-0.1)
      expect(pose[15].visibility).toBe(0.95)
    }
  })

  it('counts when there is a sleeve, or when the hand network has found the hand', () => {
    const pose = person({ elbow: 0.94, wrist: 0.95 })
    expect(withoutImagined(pose, none, all('clothes'), PPM)).toBe(pose)
    expect(withoutImagined(pose, { l: new Float32Array(63), r: new Float32Array(63) }, all('faceSkin'), PPM)).toBe(pose)
  })
})

describe('legs that the photo does not show', () => {
  /** A portrait down to the hips: the network has the legs crossed, and far behind the person. */
  function portrait(knee: number, ankle: number): PosePoint[] {
    const pose = person({ elbow: 1, wrist: 1 })
    for (const [k, s] of [[0, 1], [1, -1]] as const)
      for (const [i, x, y, z, visibility] of [[25, -0.1, 0.35, 0.3, knee], [27, -0.2, 0.6, 0.6, ankle], [29, -0.2, 0.65, 0.65, ankle], [31, -0.2, 0.7, 0.55, ankle]] as const)
        pose[i + k] = { x: 400 + s * x * PPM, y: 600 + y * PPM, world: [s * x, y, z], visibility }
    return pose
  }
  const long = (a: number[], b: number[]) => Math.hypot(...a.map((v, c) => v - b[c]))

  it('stand straight below the hips', () => {
    const out = standUnseen(portrait(0.1, 0.05), photo, PPM)
    for (const [k, s] of [[0, 1], [1, -1]] as const) {
      const [hip, knee, ankle, heel, toe] = [23, 25, 27, 29, 31].map((i) => out[i + k])
      // nearly plumb, not crossed, and as long as legs are
      expect(Math.abs(ankle.world[2] - hip.world[2])).toBeLessThan(0.08)
      expect(ankle.world[0] * s).toBeGreaterThan(0.08)
      expect(ankle.world[0] * s).toBeLessThan(0.2)
      expect(long(hip.world, knee.world)).toBeGreaterThan(0.35)
      expect(long(knee.world, ankle.world)).toBeGreaterThan(0.35)
      // toes ahead of the heel, which is towards the camera here
      expect(toe.world[2]).toBeLessThan(heel.world[2] - 0.1)
      // nothing is certain about them, and the marks in the photo are where they would be
      expect(ankle.visibility).toBeLessThan(0.2)
      expect(ankle.y - hip.y).toBeCloseTo((ankle.world[1] - hip.world[1]) * PPM, 3)
    }
  })

  it('stand below the knees when those are seen', () => {
    const out = standUnseen(portrait(0.9, 0.05), photo, PPM)
    const [hip, knee, ankle] = [23, 25, 27].map((i) => out[i].world)
    expect(out[25]).toEqual(portrait(0.9, 0.05)[25])
    expect(ankle[1] - knee[1]).toBeGreaterThan(0.3)
    // no knee bends forwards: the thigh points backwards here, away from the camera
    const [thigh, calf] = [Math.atan2(knee[2] - hip[2], knee[1] - hip[1]), Math.atan2(ankle[2] - knee[2], ankle[1] - knee[1])]
    expect(thigh).toBeGreaterThan(0.5)
    expect(calf).toBeGreaterThan(thigh)
    expect(calf).toBeLessThan(thigh + 0.1)
  })

  it('stand plumb below knees that are held forwards', () => {
    const pose = portrait(0.9, 0.05)
    for (const k of [0, 1]) pose[25 + k] = { ...pose[25 + k], world: [k ? -0.12 : 0.12, 0.15, -0.35] }
    const out = standUnseen(pose, photo, PPM)
    const [knee, ankle] = [25, 27].map((i) => out[i].world)
    expect(Math.abs(ankle[2] - knee[2])).toBeLessThan(0.05)
    expect(ankle[1] - knee[1]).toBeGreaterThan(0.35)
  })

  it('go on in the line of a trunk that leans back, but not of one that leans forward', () => {
    // the shoulders 14 cm behind the hips, then before them
    const [back, forward] = [0.14, -0.14].map((z) => {
      const pose = portrait(0.1, 0.05)
      for (const i of [11, 12]) pose[i] = { ...pose[i], world: [pose[i].world[0], pose[i].world[1], z] }
      const out = standUnseen(pose, photo, PPM)
      return Math.atan2(out[27].world[2] - out[23].world[2], out[27].world[1] - out[23].world[1])
    })
    const lean = Math.atan2(0.14, 0.5)
    // z points away: legs that go on in the line of the trunk have the feet nearer to the viewer than the hips
    expect(back).toBeLessThan(-lean + 0.12)
    expect(back).toBeGreaterThan(-lean - 0.02)
    expect(Math.abs(forward)).toBeLessThan(0.15)
  })

  it('stay as they are in a photo of the whole body', () => {
    const pose = portrait(0.9, 0.9)
    expect(standUnseen(pose, photo, PPM)).toBe(pose)
  })
})
